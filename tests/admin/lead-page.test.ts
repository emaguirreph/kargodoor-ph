import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import type { D1Database } from "@cloudflare/workers-types";
import type { SendEmail } from "../../lib/admin/email-verification";
import type { AdminUser } from "../../lib/admin/security";
import { emailLeadMessage, leadMessagesEmailed, leadPageBody } from "../../lib/admin/lead-page";

const NOW = Date.parse("2026-12-22T04:00:00Z");
const user = { id: "u1", name: "Em" } as AdminUser;

function setup() {
  const sql = new DatabaseSync(":memory:");
  sql.exec(`CREATE TABLE leads (id TEXT, email TEXT, archived_at TEXT);
    CREATE TABLE activity_log (id TEXT, admin_user_id TEXT, action TEXT, entity_type TEXT, entity_id TEXT, old_value TEXT, new_value TEXT, notes TEXT, created_at TEXT);
    INSERT INTO leads VALUES ('a','maria@example.com',NULL),('none',NULL,NULL),('old','old@example.com','2026-12-01')`);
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
  return { db: { prepare } as unknown as D1Database, sent, send: (async (m) => { sent.push(m); }) as SendEmail };
}
const form = (values: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(values)) f.set(k, v); return f; };

test("Send email sends the edited text once, to the lead's saved address", async () => {
  const { db, sent, send } = setup();
  const message = form({ id: "a", stage: "initial", message: "Hi Maria!\r\n\r\n<b>edited</b>" });
  assert.equal(await emailLeadMessage(db, message, user, send, NOW), "initial");
  assert.equal(sent[0].to, "maria@example.com");
  assert.equal(sent[0].from, "KargoDoor PH <hello@kargodoorph.com>");
  assert.equal(sent[0].replyTo, "kargodoorph@gmail.com");
  assert.equal(sent[0].text, "Hi Maria!\n\n<b>edited</b>");
  assert.doesNotMatch(sent[0].html, /<b>/);
  await assert.rejects(emailLeadMessage(db, message, user, send, NOW + 30_000), /less than a minute/);
  assert.ok((await leadMessagesEmailed(db, "a")).has("initial"));
  assert.equal(sent.length, 1);
});

test("no email goes out without an address, for archived leads, or for unknown messages", async () => {
  const { db, sent, send } = setup();
  await assert.rejects(emailLeadMessage(db, form({ id: "none", stage: "initial", message: "x" }), user, send, NOW), /no valid email/);
  await assert.rejects(emailLeadMessage(db, form({ id: "old", stage: "initial", message: "x" }), user, send, NOW), /not found/);
  await assert.rejects(emailLeadMessage(db, form({ id: "a", stage: "toString", message: "x" }), user, send, NOW), /Choose/);
  await assert.rejects(emailLeadMessage(db, form({ id: "a", stage: "initial", message: " " }), user, send, NOW), /1 to/);
  assert.equal(sent.length, 0);
});

test("buttons show only for the contact details the lead gave", () => {
  const body = (lead: Record<string, unknown>) => leadPageBody({ id: "a", full_name: "Maria", density_kg_cbm: null, ...lead }, {
    path: "/admin/leads", csrf: "c", canWrite: true, item: "", messages: [{ key: "initial", title: "Initial Reply", body: "Hi & hello" }],
    emailed: new Map(), automaticEmails: [], followups: "", manage: "", saved: false, justEmailed: "",
  });
  const both = body({ phone: "0917 123 4567", email: "m@example.com" });
  assert.match(both, /wa\.me\/639171234567\?text=Hi%20%26%20hello/);
  assert.match(both, /Send email/);
  const none = body({ phone: "Not given", email: null });
  assert.doesNotMatch(none, /wa\.me|Send email/);
  assert.match(none, /gave no email address or Philippine mobile number/);
  assert.match(none, /data-copy-source/);
});
