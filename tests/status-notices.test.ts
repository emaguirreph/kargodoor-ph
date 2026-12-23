import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import type { D1Database } from "@cloudflare/workers-types";
import { runStatusNotices, semaphoreSender, setNoticeSetting, smsNumber, smsProvider, smsSender } from "../lib/notices/status-notices";
import { statusEmail, statusSms, statusStages, type StatusNoticeInput } from "../lib/notices/status-messages";
import { emailNotification, notificationButtons, switchAutomaticEmails } from "../lib/admin/notification-buttons";
import { shipmentNoticesCard } from "../lib/admin/status-updates";

const MIN = 60_000, NOON = Date.parse("2026-12-22T04:00:00Z"); // 12:00 PM Manila

function setup() {
  const sql = new DatabaseSync(":memory:");
  sql.exec("PRAGMA foreign_keys=OFF");
  for (const file of readdirSync("migrations/admin").sort()) sql.exec(readFileSync(`migrations/admin/${file}`, "utf8"));
  // Like D1, bind() returns a new statement.
  const prepare = (query: string, args: unknown[] = []): Record<string, unknown> => ({
    bind: (...v: unknown[]) => prepare(query, v),
    async all() { return { results: sql.prepare(query).all(...(args as never[])) }; },
    async first() { return sql.prepare(query).get(...(args as never[])) ?? null; },
    async run() { return { meta: sql.prepare(query).run(...(args as never[])) }; },
  });
  const db = { prepare, async batch(list: { run(): Promise<unknown> }[]) { for (const s of list) await s.run(); } } as unknown as D1Database;
  const emails: { to: string; subject: string; text: string }[] = [], texts: string[][] = [];
  let failing = false;
  const run = (now: number) => runStatusNotices(db,
    async (m) => { if (failing) throw new Error("resend down"); emails.push(m); },
    async (n, m) => { texts.push([n, m]); }, now);
  const add = (id: string, status: string, more: Record<string, unknown> = {}, customer: Record<string, unknown> = {}) => {
    const put = (table: string, row: Record<string, unknown>) => sql.prepare(`INSERT INTO ${table} (${Object.keys(row)}) VALUES (${Object.keys(row).map(() => "?")})`).run(...(Object.values(row) as never[]));
    put("customers", { id: `c-${id}`, customer_code: `KDOOR-${id}`, full_name: "Maria Santos", mobile: "0917 123 4567", email: "Maria@Example.com", created_at: "x", updated_at: "x", ...customer });
    put("shipments", { id, customer_id: `c-${id}`, tracking_number: `KDSEA-${id}`, service_type: "Sea Freight", china_warehouse: "Guangzhou", cbm: 0.3, weight_kg: 40, status, shipping_charge: 425000, delivery_charge: 0, payment_status: "Unpaid", created_at: "x", updated_at: "x", ...more });
  };
  const status = (id: string, value: string) => sql.prepare("UPDATE shipments SET status=? WHERE id=?").run(value, id);
  return { sql, db, emails, texts, run, add, status, fail: (on: boolean) => { failing = on; } };
}

test("off by default; turning on never messages about where cargo already is", async () => {
  const t = setup();
  t.add("100001", "China Port");
  assert.equal((await t.run(NOON)).skipped, "off");
  t.add("100002", "Sea Transit");
  await setNoticeSetting(t.db, "email", true, NOON);
  await t.run(NOON + MIN); await t.run(NOON + 60 * MIN);
  assert.equal(t.emails.length, 0);
});

test("one email per status after 15 minutes, texts only for China Warehouse and Malabon", async () => {
  const t = setup();
  await setNoticeSetting(t.db, "email", true, NOON); await setNoticeSetting(t.db, "sms", true, NOON);
  t.add("200001", "Awaiting Supplier Dispatch");
  let now = NOON;
  const stages = ["China Warehouse", "China Port", "Sea Transit", "Manila Port", "Gatepass", "Malabon Warehouse", "Delivered"];
  t.sql.exec("UPDATE shipments SET verified_cbm=0.35, verified_weight_kg=42");
  for (const stage of [null, ...stages]) {
    if (stage) t.status("200001", stage);
    await t.run(now); const before = t.emails.length;
    await t.run(now + 10 * MIN); assert.equal(t.emails.length, before, "waits");
    await t.run(now + 16 * MIN); assert.equal(t.emails.length, before + 1, String(stage));
    await t.run(now + 31 * MIN); assert.equal(t.emails.length, before + 1, "once");
    now += 32 * MIN;
  }
  assert.equal(t.emails.length, 8);
  assert.equal(t.emails[0].to, "maria@example.com");
  assert.deepEqual(t.texts.map(([n]) => n), ["639171234567", "639171234567"]);
  assert.match(t.texts[0][1], /arrived at our China warehouse/);
  assert.match(t.texts[1][1], /Balance: P4,250\. Payment and pickup steps are in your email/);
  assert.match(await shipmentNoticesCard(t.db, "200001"), /Malabon Warehouse<\/td><td>✅ Sent/);
});

test("a wrong tap fixed in time sends nothing, and moving backwards never re-announces", async () => {
  const t = setup();
  await setNoticeSetting(t.db, "email", true, NOON);
  t.add("300001", "China Port"); await t.run(NOON); await t.run(NOON + 16 * MIN);
  assert.equal(t.emails.length, 1);
  t.status("300001", "Delivered"); await t.run(NOON + 20 * MIN);
  t.status("300001", "China Port"); await t.run(NOON + 40 * MIN); await t.run(NOON + 60 * MIN);
  assert.equal(t.emails.length, 1);
  t.status("300001", "China Warehouse"); await t.run(NOON + 65 * MIN); await t.run(NOON + 90 * MIN);
  assert.equal(t.emails.length, 1, "backwards");
  t.status("300001", "Delivered"); await t.run(NOON + 95 * MIN); await t.run(NOON + 115 * MIN);
  assert.match(t.emails[1].subject, /was delivered/);
});

test("nights wait for 8 AM; cancelled, archived and old delivered records are never sent", async () => {
  const t = setup();
  await setNoticeSetting(t.db, "email", true, NOON);
  const night = Date.parse("2026-12-22T14:00:00Z"); // 10 PM
  t.add("400001", "Gatepass"); t.add("400002", "Cancelled"); t.add("400003", "Delivered"); t.add("400004", "China Port", { archived_at: "x" });
  await t.run(night); assert.equal((await t.run(night + 20 * MIN)).skipped, "night");
  await t.run(Date.parse("2026-12-23T00:05:00Z"));
  assert.deepEqual(t.emails.map((m) => m.subject), ["Your shipment cleared customs | KDSEA-400001"]);
});

test("Malabon waits for a final bill, and shows the balance or Fully paid", async () => {
  const t = setup();
  await setNoticeSetting(t.db, "email", true, NOON);
  t.add("500001", "Malabon Warehouse", { shipping_charge: 0 });
  await t.run(NOON); await t.run(NOON + 16 * MIN);
  assert.match(await shipmentNoticesCard(t.db, "500001"), /Waiting for the shipping fee/);
  t.sql.exec("UPDATE shipments SET shipping_charge=425000"); await t.run(NOON + 31 * MIN);
  assert.match(await shipmentNoticesCard(t.db, "500001"), /Waiting for the verified CBM/);
  assert.equal(t.emails.length, 0);
  t.sql.exec("UPDATE shipments SET verified_cbm=0.35");
  t.sql.exec("INSERT INTO invoices (id,invoice_number,customer_id,shipment_id,subtotal,delivery_charge,total,status,created_at,updated_at) VALUES ('i','INV-1','c-500001','500001',425000,0,425000,'Unpaid','x','x')");
  t.sql.exec("INSERT INTO payments (id,invoice_id,customer_id,amount,payment_method,payment_date,created_at) VALUES ('p','i','c-500001',125000,'GCash','2026-12-22','x')");
  await t.run(NOON + 46 * MIN);
  assert.equal(t.emails[0].subject, "Ready for pickup: KDSEA-500001 | Balance: ₱3,000");
  assert.match(t.emails[0].text, /💰 Balance: ₱3,000/);
});

test("failed emails retry 3 times, then the text stops pointing to the email", async () => {
  const t = setup();
  await setNoticeSetting(t.db, "email", true, NOON); await setNoticeSetting(t.db, "sms", true, NOON);
  t.add("600001", "Malabon Warehouse", { verified_cbm: 0.35 }); t.fail(true);
  await t.run(NOON);
  for (let i = 1; i <= 5; i++) await t.run(NOON + (i * 16) * MIN);
  const row = t.sql.prepare("SELECT * FROM status_notices").get() as Record<string, unknown>;
  assert.deepEqual([row.state, row.email_status, row.email_attempts, row.sms_status, row.detail], ["done", "failed", 3, "sent", "resend down"]);
  assert.equal(t.texts.length, 1);
  assert.match(t.texts[0][1], /Message us at 0919 932 3077/);
});

test("customers without an email or mobile are recorded, not retried", async () => {
  const t = setup();
  await setNoticeSetting(t.db, "email", true, NOON); await setNoticeSetting(t.db, "sms", true, NOON);
  t.add("700001", "China Warehouse", {}, { email: null, mobile: "+86 138 0013 8000" });
  await t.run(NOON); await t.run(NOON + 16 * MIN);
  const row = t.sql.prepare("SELECT * FROM status_notices").get() as Record<string, unknown>;
  assert.deepEqual([row.state, row.email_status, row.sms_status], ["done", "none", "none"]);
});

test("before migration 0058 the cron does nothing", async () => {
  const sql = new DatabaseSync(":memory:");
  const db = { prepare: (q: string) => ({ async all() { return { results: sql.prepare(q).all() }; } }) } as unknown as D1Database;
  assert.equal((await runStatusNotices(db, async () => {}, async () => {}, NOON)).skipped, "no tables");
});

test("wording: approved subjects, no leftover bill when paid, texts fit one SMS", () => {
  const base: StatusNoticeInput = { customerName: "Maximiliano-Alejandro Ñunez", tracking: "KDSEA-827479", item: "<b>Bags</b>", quantity: 3, service: "Sea Freight", warehouse: "Guangzhou", received: "2026-12-22", eta: "2027-01-26", declaredCbm: 0.3, declaredWeight: 40, verifiedCbm: 0.35, verifiedWeight: 42, balance: 12552950, fullyPaid: false };
  for (const stage of statusStages) {
    const email = statusEmail(stage, base);
    assert.ok(email.text.endsWith("💚💙 KargoDoor PH"));
    assert.doesNotMatch(email.html, /<b>Bags|undefined|null|NaN/);
    for (const paid of [true, false]) for (const emailed of [true, false]) {
      const sms = statusSms(stage, { ...base, fullyPaid: paid }, emailed);
      assert.equal(sms !== null, stage === "china-warehouse" || stage === "malabon-warehouse");
      if (sms) { assert.ok(sms.length <= 160, `${sms.length}`); assert.match(sms, /^[\x20-\x7e]+$/); assert.doesNotMatch(sms, /https?:|\.com/); }
    }
  }
  assert.match(statusEmail("sea-transit", base).text, /Estimated Arrival Date: Jan 26, 2027/);
  const paid = statusEmail("malabon-warehouse", { ...base, fullyPaid: true });
  assert.match(paid.subject, /\| Fully paid$/);
  assert.doesNotMatch(paid.text, /GCash|Balance|Total Due|screenshot/);
  assert.match(paid.text, /PICKUP VIA LALAMOVE/);
  const big = statusEmail("malabon-warehouse", { ...base, verifiedCbm: 2.4 });
  assert.match(big.subject, /^Ready for delivery or pickup/);
  assert.match(big.text, /Reply "Delivery"/);
});

test("Semaphore needs a message_id, and mobile numbers are normalised", async () => {
  const reply = (body: string, status = 200) => semaphoreSender({ SEMAPHORE_API_KEY: "k" }, (async (_u: string, init: RequestInit) => { assert.match(String(init.body), /sendername=KargoDoorPH/); return new Response(body, { status }); }) as unknown as typeof fetch)("639171234567", "hi");
  await reply('[{"message_id":1,"status":"Pending"}]');
  await assert.rejects(reply('{"sendername":["not approved"]}'), /not approved/);
  await assert.rejects(semaphoreSender({})("639171234567", "hi"), /SEMAPHORE_API_KEY/);
  for (const n of ["09171234567", "+63 917 123 4567", "9171234567"]) assert.equal(smsNumber(n), "639171234567");
  assert.equal(smsNumber("8123 4567"), null);
});

test("the automatic email switch is logged and never messages current shipments", async () => {
  const t = setup();
  t.add("800001", "China Port");
  const user = { id: "admin-1", name: "Em", email: "em@example.com", role: "Owner" } as never;
  const flip = (value: string) => switchAutomaticEmails(t.db, new URLSearchParams({ csrf: "x", action: "automatic_emails", id: "800001", value }), user, NOON);
  const settings = async () => (await notificationButtons(t.db, "800001", { path: "/", csrf: "x" })).settings;
  await assert.rejects(flip("maybe"), /on or off/);
  await flip("on");
  assert.match(await settings(), /all shipments: ON/);
  await t.run(NOON + MIN); await t.run(NOON + 60 * MIN);
  assert.equal(t.emails.length, 0);
  await flip("off");
  assert.match(await settings(), /all shipments: OFF/);
  assert.equal(t.sql.prepare("SELECT COUNT(*) AS n FROM activity_log WHERE action='status_updates'").get()!.n, 2);
});

test("textbee is used until a Semaphore key is added", async () => {
  const calls: [string, RequestInit][] = [];
  const reply = (body: string, status = 200) => (async (url: string, init: RequestInit) => { calls.push([url, init]); return new Response(body, { status }); }) as unknown as typeof fetch;
  await smsSender({ TEXTBEE_API_KEY: "k" }, reply('{"data":{"success":true,"smsBatchId":"b1"}}'))("639171234567", "hi");
  assert.equal(calls[0][0], "https://api.textbee.dev/api/v1/gateway/send-sms");
  assert.deepEqual(JSON.parse(String(calls[0][1].body)), { recipients: ["+639171234567"], message: "hi" });
  await assert.rejects(smsSender({ TEXTBEE_API_KEY: "k" }, reply('{"message":"no enabled device"}', 400))("639171234567", "hi"), /no enabled device/);
  assert.equal(smsProvider({ TEXTBEE_API_KEY: "k", SEMAPHORE_API_KEY: "s" }), "Semaphore");
  assert.equal(smsProvider({}), null);
});

test("notification buttons: WhatsApp and email on every customer message, with the real balance", async () => {
  const t = setup();
  t.add("900001", "China Port");
  const load = () => notificationButtons(t.db, "900001", { path: "/admin/shipments", csrf: "token" });
  let buttons = await load();
  const port = buttons.footer("china-port", "box", "Hi & welcome");
  assert.match(port, /https:\/\/wa\.me\/639171234567\?text=Hi%20%26%20welcome/); assert.match(port, /Send email<\/button>/);
  assert.equal(buttons.footer("rider-pickup", "box", "x"), "");
  assert.match(buttons.settings, /all shipments: OFF/);
  // No bill leaves before it is final.
  assert.match(buttons.footer("malabon-warehouse", "box", "x"), /Waiting for the verified CBM/);
  assert.doesNotMatch(buttons.footer("payment-request", "box", "x"), /wa\.me/);
  t.sql.exec("UPDATE shipments SET verified_cbm=0.35, verified_weight_kg=42");
  buttons = await load();
  assert.match(buttons.footer("malabon-warehouse", "box", "x"), /wa\.me/);
  const list: Array<[string, string, string]> = [["payment-request", "", "Hi\n💰 Total Due: ₱4,250\nPay"]];
  assert.deepEqual(buttons.adjust(list), list);
  t.sql.exec("UPDATE customers SET mobile='12345', email=''");
  assert.match((await load()).footer("china-port", "box", "x"), /Add a Philippine mobile[\s\S]*Add an email/);
  t.sql.exec("UPDATE shipments SET archived_at='x'");
  assert.equal((await load()).footer("china-port", "box", "x"), "");
});

test("sending a notification by hand emails the edited text once and stops the automatic copy", async () => {
  const t = setup();
  await setNoticeSetting(t.db, "email", true, NOON);
  t.add("900002", "China Port"); await t.run(NOON);
  const user = { id: "admin-1", name: "Em", email: "em@example.com", role: "Owner" } as never;
  const sent: { to: string; subject: string; text: string; html: string }[] = [];
  const form = (stage: string, message = "Edited <b>\nhttps://www.kargodoorph.com/track?tracking=1") => new URLSearchParams({ csrf: "x", action: "email_notification", id: "900002", stage, message });
  const post = (f: URLSearchParams, now = NOON + MIN) => emailNotification(t.db, f, user, async (m) => { sent.push(m); }, now);
  await assert.rejects(emailNotification(t.db, form("china-port"), user, async () => { throw new Error("resend down"); }, NOON), /resend down/);
  await post(form("china-port"));
  assert.equal(sent[0].to, "maria@example.com"); assert.equal(sent[0].subject, "Your shipment cleared China customs | KDSEA-900002");
  assert.match(sent[0].html, /Edited &#?\w+;b/); assert.match(sent[0].html, /<a href="https:/);
  await assert.rejects(post(form("china-port")), /less than a minute/);
  await assert.rejects(post(form("rider-pickup")), /Choose a customer message/);
  await assert.rejects(post(form("malabon-warehouse")), /Waiting for the verified/);
  await t.run(NOON + 20 * MIN); assert.equal(t.emails.length, 0, "no automatic copy");
  t.status("900002", "Sea Transit"); await t.run(NOON + 21 * MIN); await t.run(NOON + 40 * MIN);
  assert.equal(t.emails.length, 1, "the next status is still automatic");
  assert.match((await notificationButtons(t.db, "900002", { path: "/", csrf: "x" })).footer("china-port", "b", "x"), /Emailed Dec 22/);
});

test("Payment Received can only be sent from the shipment once it is fully paid", async () => {
  const t = setup();
  t.add("900003", "Malabon Warehouse", { verified_cbm: 0.35, verified_weight_kg: 42 });
  const footer = async () => (await notificationButtons(t.db, "900003", { path: "/", csrf: "x" })).footer("payment-received", "box", "x");
  const user = { id: "admin-1", name: "Em", email: "em@example.com", role: "Owner" } as never;
  const subjects: string[] = [];
  const send = () => emailNotification(t.db, new URLSearchParams({ csrf: "x", action: "email_notification", id: "900003", stage: "payment-received", message: "Paid" }), user, async (m) => { subjects.push(m.subject); }, NOON);
  assert.doesNotMatch(await footer(), /wa\.me|Send email<\/button>/);
  await assert.rejects(send(), /fully paid/);
  t.sql.exec("INSERT INTO invoices (id,invoice_number,customer_id,shipment_id,subtotal,delivery_charge,total,status,created_at,updated_at) VALUES ('i1','KD-INV-1','c-900003','900003',425000,0,425000,'Paid','x','x')");
  assert.match(await footer(), /wa\.me[\s\S]*Send email<\/button>/);
  await send();
  assert.deepEqual(subjects, ["Payment received, thank you | KDSEA-900003"]);
});
