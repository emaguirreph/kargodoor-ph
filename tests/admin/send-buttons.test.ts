import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import type { D1Database } from "@cloudflare/workers-types";
import type { SendEmail } from "../../lib/admin/email-verification";
import type { AdminUser } from "../../lib/admin/security";
import { emailFollowup } from "../../lib/admin/lead-followup-email";
import { invoiceMessages, shipmentStatusMessages } from "../../lib/admin/customer-messages";
import { emailMessage, messagesEmailed, sendButtons, shareButtons } from "../../lib/admin/send-buttons";

const NOW = Date.parse("2026-12-22T04:00:00Z");
const user = { id: "u1", name: "Em" } as AdminUser;

function setup() {
  const sql = new DatabaseSync(":memory:");
  sql.exec(`CREATE TABLE activity_log (id TEXT, admin_user_id TEXT, action TEXT, entity_type TEXT, entity_id TEXT, old_value TEXT, new_value TEXT, notes TEXT, created_at TEXT);
    CREATE TABLE leads (id TEXT, email TEXT, lead_status TEXT, sales_status TEXT, contacted_status TEXT, archived_at TEXT, updated_at TEXT, followup_started_at TEXT, followup_step INTEGER, followup_last_at TEXT, followup_stopped_at TEXT);
    INSERT INTO leads VALUES ('a','maria@example.com','Active','Contacted','No',NULL,'r1','2026-12-20T04:00:00.000Z',0,NULL,NULL)`);
  const prepare = (query: string) => {
    let args: unknown[] = [];
    return {
      bind(...v: unknown[]) { args = v; return this; },
      async all() { return { results: sql.prepare(query).all(...(args as never[])) }; },
      async first() { return sql.prepare(query).get(...(args as never[])) ?? null; },
      async run() { return { meta: sql.prepare(query).run(...(args as never[])) }; },
    };
  };
  const sent: Parameters<SendEmail>[0][] = [];
  return { sql, db: { prepare } as unknown as D1Database, sent, send: (async (m) => { sent.push(m); }) as SendEmail };
}
const buttons = { boxId: "box", body: "Hi & hello", path: "/admin/invoices", csrf: "t", fields: { action: "email_invoice" } };

test("buttons show only what the customer's contact details allow", () => {
  const both = sendButtons({ ...buttons, phone: "0917 123 4567", email: "maria@example.com" });
  assert.match(both, /https:\/\/wa\.me\/639171234567\?text=Hi%20%26%20hello/);
  assert.match(both, />Send email</);
  const none = sendButtons({ ...buttons, phone: "FB Messenger", email: "" });
  assert.doesNotMatch(none, /wa\.me|Send email</);
  assert.match(none, /Add a Philippine mobile number for WhatsApp and an email address/);
  const held = sendButtons({ ...buttons, phone: "09171234567", email: "maria@example.com", hold: "Not paid yet." });
  assert.match(held, /wa\.me/);
  assert.doesNotMatch(held, />Send email</);
  assert.match(held, /Not paid yet\./);
  assert.match(shareButtons("box", "a\nb", "Price"), /wa\.me\/\?text=a%0Ab.*mailto:\?subject=Price&amp;body=a%0D%0Ab/);
});

test("an email sends the edited text once a minute, and the log never holds the message", async () => {
  const { sql, db, sent, send } = setup();
  const mail = { action: "email_account_setup", entityType: "customers", entityId: "c1", key: "account-setup", to: "maria@example.com", subject: "Your account", message: "Password: secret-1\r\nBye" };
  await emailMessage(db, mail, user, send, NOW);
  assert.deepEqual([sent.length, sent[0]!.to, sent[0]!.text], [1, "maria@example.com", "Password: secret-1\nBye"]);
  assert.doesNotMatch(JSON.stringify(sql.prepare("SELECT * FROM activity_log").all()), /secret-1/);
  assert.equal((await messagesEmailed(db, "email_account_setup", "c1")).get("account-setup"), new Date(NOW).toISOString());
  await assert.rejects(emailMessage(db, mail, user, send, NOW + 5000), /less than a minute/);
  await assert.rejects(emailMessage(db, { ...mail, message: "Password: [Click Create Customer Account above]" }, user, send, NOW + 90_000), /no temporary password/);
  await assert.rejects(emailMessage(db, { ...mail, to: "" }, user, send, NOW + 90_000), /no valid email/);
  assert.equal(sent.length, 1);
});

test("a follow-up email marks the step Sent, never sends twice, and a failed send can be retried", async () => {
  const { sql, db, sent, send } = setup();
  const now = new Date(NOW).toISOString();
  const lead = () => ({ ...sql.prepare("SELECT * FROM leads").get()! }) as Record<string, unknown>;
  const form = new FormData(); form.set("step", "1"); form.set("message", "Kumusta po");
  const before = lead();
  await assert.rejects(emailFollowup(db, before, form, user, async () => { throw new Error("down"); }, now), /down/);
  assert.deepEqual(lead(), before);
  const results = await Promise.allSettled([1, 2].map(() => emailFollowup(db, before, form, user, send, now)));
  assert.deepEqual(results.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
  assert.deepEqual([sent.length, sent[0]!.text, lead().followup_step, lead().contacted_status], [1, "Kumusta po", 1, "Yes"]);
});

test("Payment Received lists the shipment details, the same on the invoice and the shipment", () => {
  const shipment = { customerName: "Serene Villena", invoiceNumber: "KD-INV-1", tracking: "KDSEA-1", item: "Bags", quantity: 2, declaredCbm: "0.3", declaredWeight: "40", verifiedCbm: "0.35", verifiedWeight: "42", warehouse: "Guangzhou", status: "Malabon Warehouse" };
  const pick = (list: Array<[string, string, string]>) => list.find(([key]) => key === "payment-received")![2];
  const body = pick(invoiceMessages({ ...shipment, total: 100, paid: 100 }));
  assert.equal(body, [
    "Hi Serene! 😊 We received your full payment. Your invoice KD-INV-1 is fully paid! ✅", "",
    "📦 SHIPMENT DETAILS", "• Tracking No.: KDSEA-1", "• Item: Bags", "• Quantity: 2 pcs",
    "• Verified Gross Volume (CBM): 0.35", "• Verified Weight (kg): 42", "• Origin Warehouse: Guangzhou", "• Current Status: Malabon Warehouse", "",
    "We'll arrange your pickup or delivery next.", "", "💚💙 KargoDoor PH",
  ].join("\n"));
  assert.equal(pick(shipmentStatusMessages(shipment)), body);
  // Blank fields are left out, and a delivered shipment has nothing left to arrange.
  const delivered = pick(shipmentStatusMessages({ ...shipment, item: null, warehouse: "", status: "Delivered" }));
  assert.doesNotMatch(delivered, /Item:|Origin Warehouse|arrange/);
});
