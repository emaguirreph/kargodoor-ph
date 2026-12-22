import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import type { D1Database } from "@cloudflare/workers-types";
import type { AdminUser } from "../../lib/admin/security";
import { CONTACTED_SQL, SALES_SQL, TO_CONTACT_SQL, markContactedByWhatsApp, oneContacted } from "../../lib/admin/lead-contacted";
import { automaticEmailsSent } from "../../lib/leads/lead-emails";

const user = { id: "u1", name: "Em" } as AdminUser;
const uuid = (n: number) => `${String(n).repeat(8)}-1111-1111-1111-111111111111`;

function setup() {
  const sql = new DatabaseSync(":memory:");
  for (const file of ["0020_leads", "0021_lead_contact_and_lifecycle", "0055_lead_followups", "0057_lead_emails"]) sql.exec(readFileSync(`migrations/admin/${file}.sql`, "utf8"));
  sql.exec("CREATE TABLE activity_log (id TEXT, admin_user_id TEXT, action TEXT, entity_type TEXT, entity_id TEXT, new_value TEXT, created_at TEXT)");
  const add = (n: number, contacted: string, sales: string) => sql.prepare("INSERT INTO leads (id,lead_code,full_name,phone,service_type,cbm,weight_kg,estimated_rate,contacted_status,sales_status,notes,consent,created_at,updated_at) VALUES (?,?,'P','09171111111','Sea Freight',1,100,0,?,?,'Item: Bags',1,'2026-12-20','r0')").run(uuid(n), `L-${n}`, contacted, sales);
  type Statement = { run: () => Promise<{ meta: unknown }> };
  const prepare = (query: string) => {
    let args: unknown[] = [];
    return {
      bind(...v: unknown[]) { args = v; return this; },
      async all() { return { results: sql.prepare(query).all(...(args as never[])) }; },
      async first() { return sql.prepare(query).get(...(args as never[])) ?? null; },
      async run() { return { meta: sql.prepare(query).run(...(args as never[])) }; },
    };
  };
  const batch = async (list: Statement[]) => { const out = []; for (const s of list) out.push(await s.run()); return out; };
  const row = (n: number) => ({ ...sql.prepare("SELECT contacted_status c, contact_method m, sales_status s, notes, followup_started_at f, updated_at u FROM leads WHERE id=?").get(uuid(n)) });
  return { sql, add, row, db: { prepare, batch } as unknown as D1Database };
}

test("tapping WhatsApp marks the lead Contacted, starts follow-ups, and a second tap changes nothing", async () => {
  const { sql, add, row, db } = setup();
  add(1, "No", "New");
  assert.deepEqual(await markContactedByWhatsApp(db, uuid(1), user, "t1"), { previous: "r0", revision: "t1", contacted: "Yes", method: "WhatsApp", changed: true });
  assert.deepEqual(row(1), { c: "Yes", m: "WhatsApp", s: "New", notes: "Item: Bags", f: "t1", u: "t1" });
  assert.equal((await markContactedByWhatsApp(db, uuid(1), user, "t2")).changed, false);
  assert.equal(row(1).u, "t1");
  assert.equal(sql.prepare("SELECT COUNT(*) n FROM activity_log").get()!.n, 1);
});

test("Follow-up Needed and archived leads are left alone", async () => {
  const { sql, add, row, db } = setup();
  add(1, "Follow-up Needed", "Quotation Sent"); add(2, "No", "New");
  sql.exec(`UPDATE leads SET archived_at='x' WHERE id='${uuid(2)}'`);
  assert.equal((await markContactedByWhatsApp(db, uuid(1), user)).changed, false);
  assert.equal(row(1).c, "Follow-up Needed");
  await assert.rejects(markContactedByWhatsApp(db, uuid(2), user), /not found/);
});

test("a lead saved with the old Sales choice reads as Contacted: Yes, Sales: New, in code and in SQL", () => {
  const { sql, add } = setup();
  add(1, "No", "Contacted"); add(2, "Follow-up Needed", "Contacted"); add(3, "No", "New"); add(4, "Yes", "Quotation Sent");
  for (const lead of sql.prepare("SELECT * FROM leads").all() as Record<string, unknown>[]) {
    const seen = oneContacted(lead);
    assert.deepEqual({ ...sql.prepare(`SELECT ${CONTACTED_SQL} c, ${SALES_SQL} s FROM leads WHERE id=?`).get(lead.id as string) }, { c: seen.contacted_status, s: seen.sales_status });
    assert.notEqual(seen.sales_status, "Contacted");
  }
  assert.equal(sql.prepare(TO_CONTACT_SQL).get()!.n, 1);
});

test("Auto email sent counts only automatic emails that went out", async () => {
  const { sql, db } = setup();
  const mail = sql.prepare("INSERT INTO lead_emails (lead_id,kind,email,status,error,created_at) VALUES (?,?,'a@b.co',?,?,?)");
  mail.run("auto", "inquiry", "sent", null, "2026-12-22T17:00:00Z");
  mail.run("hand", "inquiry", "sent", "Sent by hand", "2026-12-22T17:00:00Z");
  mail.run("failed", "inquiry", "failed", "x", "2026-12-22T17:00:00Z");
  assert.deepEqual([...await automaticEmailsSent(db, "2026-12-01")], [["auto", "Dec 23"]]);
});
