import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import type { D1Database } from "@cloudflare/workers-types";
import { autoApproveBooking } from "../lib/admin/bookings";
import { lastTwoExpired, openBookingCount, reopenBooking, runCustomerUpdates } from "../lib/customer/updates";

const CUSTOMER = "c0000000-0000-0000-0000-000000000001";
const day = 24 * 3600 * 1000;

/** Every admin migration on an in-memory SQLite, behind a small D1 shim. */
function fixture(before0053?: (sql: DatabaseSync) => void) {
  const sql = new DatabaseSync(":memory:");
  for (const file of readdirSync("migrations/admin").filter((f) => f.endsWith(".sql")).sort()) {
    if (file.startsWith("0053") && before0053) before0053(sql);
    sql.exec(readFileSync(`migrations/admin/${file}`, "utf8"));
  }
  const statement = (query: string) => {
    let values: unknown[] = [];
    return {
      bind(...args: unknown[]) { values = args.map((v) => (v === undefined ? null : v)); return this; },
      async first<T>() { return (sql.prepare(query).get(...(values as never[])) ?? null) as T; },
      async all<T>() { return { results: sql.prepare(query).all(...(values as never[])) as T[] }; },
      async run() { return { meta: sql.prepare(query).run(...(values as never[])) }; },
    };
  };
  const db = {
    prepare: statement,
    async batch(list: { run(): Promise<{ meta: unknown }> }[]) {
      sql.exec("BEGIN");
      try { const out = []; for (const s of list) out.push(await s.run()); sql.exec("COMMIT"); return out; }
      catch (error) { sql.exec("ROLLBACK"); throw error; }
    },
  } as unknown as D1Database;
  if (!before0053) seed(sql);
  return { sql, db };
}

function seed(sql: DatabaseSync) {
  sql.prepare("INSERT INTO admin_users VALUES ('a0000000-0000-0000-0000-000000000001','Em','em@example.test','owner','2026-01-01','2026-01-01')").run();
  sql.prepare("INSERT INTO customers (id, customer_code, full_name, mobile, email, created_at, updated_at) VALUES (?, 'KDOOR-4321', 'Juan Dela Cruz', '09171234567', 'juan@example.test', '2026-01-01', '2026-01-01')").run(CUSTOMER);
}

let n = 0;
function addBooking(sql: DatabaseSync, over: Record<string, unknown> = {}) {
  const id = `b0000000-0000-0000-0000-00000000000${++n}`;
  const row = {
    id, booking_ref: `KDSEA-10000${n}`, full_name: "Juan Dela Cruz", phone: "09171234567", email: "juan@example.test", service_type: "Sea Freight",
    delivery_mode: "Pickup", item_description: "Leather shoulder bags", quantity_text: "4 cartons", est_cbm: 0.192, est_weight_kg: 30,
    china_warehouse: "Guangzhou", supplier_contact: "Supplier Chen", estimate_amount: 185400, status: "New", customer_id: CUSTOMER,
    source: "portal", item_type: "Bags", restricted_goods: "No", created_at: new Date().toISOString(), updated_at: new Date().toISOString(), ...over,
  };
  const keys = Object.keys(row);
  sql.prepare(`INSERT INTO bookings (${keys.join(",")}) VALUES (${keys.map(() => "?").join(",")})`).run(...(Object.values(row) as never[]));
  return id;
}
const capture = () => {
  const sent: { to: string; subject: string; text: string }[] = [];
  return { sent, send: async (m: { to: string; subject: string; text: string; html: string }) => { sent.push(m); } };
};
const noPause = async () => {};

test("booking received, auto-approved and status emails go once each, with mark, address and Chinese message", async () => {
  const { sql, db } = fixture();
  const mail = capture();
  const waiting = addBooking(sql, { item_type: "Mobile phones" });
  await runCustomerUpdates(db, mail.send, new Date(), noPause);
  assert.equal(mail.sent.length, 1);
  assert.match(mail.sent[0].subject, /please don't ship yet/);
  sql.prepare("UPDATE bookings SET status = 'Declined' WHERE id = ?").run(waiting);

  const id = addBooking(sql);
  const approved = await autoApproveBooking(db, id);
  assert.ok(approved, "listed item + No is auto-approved");
  await runCustomerUpdates(db, mail.send, new Date(), noPause);
  const subjects = mail.sent.map((m) => m.subject);
  assert.ok(subjects.some((s) => /About your booking/.test(s)), "declined email");
  const ok = mail.sent.find((m) => /Booking approved/.test(m.subject))!;
  assert.ok(ok.text.includes("KDOOR-4321") && ok.text.includes("广州市白云区") && ok.text.includes("唛头"), "mark, Guangzhou address, Chinese message");
  assert.ok(ok.text.includes("₱1,854.00"));

  const count = mail.sent.length;
  await runCustomerUpdates(db, mail.send, new Date(), noPause);
  assert.equal(mail.sent.length, count, "nothing is sent twice");

  const shipment = sql.prepare("SELECT id FROM shipments").get() as { id: string };
  sql.prepare("UPDATE shipments SET status = 'China Warehouse', verified_cbm = 0.2, verified_weight_kg = 31, updated_at = ? WHERE id = ?").run(new Date().toISOString(), shipment.id);
  await runCustomerUpdates(db, mail.send, new Date(), noPause);
  const arrived = mail.sent.at(-1)!;
  assert.match(arrived.subject, /arrived at our China warehouse/);
  assert.ok(arrived.text.includes("0.2 CBM · 31 kg") && arrived.text.includes("₱1,854.00"));
});

test("old records are never emailed: the migration marks them as done", async () => {
  let old = "";
  const { db } = fixture((sql) => {
    seed(sql);
    old = `b-old-${Date.now()}`;
    sql.prepare(`INSERT INTO bookings (id, booking_ref, full_name, phone, email, service_type, delivery_mode, item_description, quantity_text, est_cbm, est_weight_kg,
      china_warehouse, supplier_contact, status, customer_id, source, created_at, updated_at) VALUES (?, 'KDSEA-999999', 'Juan', '09171234567', 'juan@example.test',
      'Sea Freight', 'Pickup', 'Bags', '1', 0.1, 10, 'Guangzhou', 'x', 'New', ?, 'portal', ?, ?)`).run(old, CUSTOMER, new Date().toISOString(), new Date().toISOString());
  });
  const mail = capture();
  await runCustomerUpdates(db, mail.send, new Date(), noPause);
  assert.equal(mail.sent.length, 0, "a booking from before the migration gets no email");
});

test("Day 3 reminder, Day 30 expiry, reopen, open-booking limit and 2 expired = manual approval", async () => {
  const { sql, db } = fixture();
  const mail = capture();
  const first = addBooking(sql);
  await autoApproveBooking(db, first);
  assert.equal(await openBookingCount(db, CUSTOMER), 1);
  const start = Date.now();
  await runCustomerUpdates(db, mail.send, new Date(start), noPause);
  mail.sent.length = 0;

  await runCustomerUpdates(db, mail.send, new Date(start + 3.5 * day), noPause);
  assert.ok(mail.sent.some((m) => /has your supplier shipped/.test(m.subject)), "Day 3 courier reminder");

  const r = await runCustomerUpdates(db, mail.send, new Date(start + 31 * day), noPause);
  assert.equal(r.expired, 1);
  assert.ok(mail.sent.some((m) => /closed: no courier after 30 days/.test(m.subject)));
  assert.equal((sql.prepare("SELECT status FROM shipments").get() as { status: string }).status, "Cancelled");
  assert.equal(await openBookingCount(db, CUSTOMER), 0);

  const ref = (sql.prepare("SELECT booking_ref FROM bookings WHERE id = ?").get(first) as { booking_ref: string }).booking_ref;
  assert.ok(await reopenBooking(db, CUSTOMER, ref));
  assert.equal((sql.prepare("SELECT status FROM shipments").get() as { status: string }).status, "Awaiting Supplier Dispatch");
  assert.equal(await openBookingCount(db, CUSTOMER), 1);

  // Two expired in a row: the next booking waits for a person.
  sql.prepare("UPDATE bookings SET expired_at = '2026-01-01' WHERE id = ?").run(first);
  addBooking(sql, { status: "Declined", expired_at: "2026-01-02", created_at: new Date(start + day).toISOString() });
  assert.ok(await lastTwoExpired(db, CUSTOMER));
  const next = addBooking(sql, { created_at: new Date(start + 2 * day).toISOString() });
  assert.equal(await autoApproveBooking(db, next), null);
});

test("12 months with no shipment marks the account inactive", async () => {
  const { sql, db } = fixture();
  const r = await runCustomerUpdates(db, null, new Date("2027-06-01T00:00:00Z"), noPause);
  assert.equal(r.inactive, 1);
  assert.ok((sql.prepare("SELECT inactive_at FROM customers").get() as { inactive_at: string }).inactive_at);
});
