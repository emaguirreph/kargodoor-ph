import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import type { D1Database } from "@cloudflare/workers-types";
import { LEAD_SAVE_WITH_FOLLOWUP_SQL, leadSaveWithFollowupBinds, CLOSE_OUT_STEP, dueStep, followupMessage, followupsSection, intlPhone, nextFollowupDate, readDueFollowups } from "../../lib/admin/lead-followups";

const base = { id: "11111111-1111-1111-1111-111111111111", full_name: "Maria Santos", phone: "0917 123 4567", lead_code: "KD-LEAD-1", service_type: "Sea Freight", sales_status: "Quotation Sent", lead_status: "Active", archived_at: null, followup_stopped_at: null, followup_step: 0, followup_last_at: null };

test("follow-up steps fall on day 1, 3, 7, 14 in Manila time and never burst", () => {
  // Started 10:00 PM Manila Dec 1 (14:00Z) → day 1 is Dec 2 Manila.
  const lead = { ...base, followup_started_at: "2026-12-01T14:00:00.000Z" };
  assert.equal(dueStep(lead, "2026-12-01T15:59:00.000Z"), null); // still Dec 1 Manila
  assert.equal(dueStep(lead, "2026-12-01T16:00:00.000Z"), 1);
  assert.equal(dueStep({ ...lead, followup_step: 1 }, "2026-12-02T16:00:00.000Z"), null);
  assert.equal(dueStep({ ...lead, followup_step: 1 }, "2026-12-03T16:00:00.000Z"), 2);
  // Quoted 8 days ago, nothing sent: only follow-up 3 shows (no burst of 1, 2, 3).
  assert.equal(dueStep(lead, "2026-12-08T16:00:00.000Z"), 3);
  assert.equal(dueStep({ ...lead, followup_step: 3 }, "2026-12-14T16:00:00.000Z"), 4);
  // After all 4, suggest Inactive 3 days after the last one.
  const done = { ...lead, followup_step: 4, followup_last_at: "2026-12-15T02:00:00.000Z" };
  assert.equal(dueStep(done, "2026-12-16T02:00:00.000Z"), null);
  assert.equal(dueStep(done, "2026-12-18T02:00:00.000Z"), CLOSE_OUT_STEP);
  assert.equal(nextFollowupDate({ ...lead, followup_step: 1 }), "2026-12-04");
});

test("stop rules: replied, converted, closed, inactive, archived, not started", () => {
  const lead = { ...base, followup_started_at: "2026-11-01T00:00:00.000Z" };
  const now = "2026-12-01T00:00:00.000Z";
  assert.equal(dueStep(lead, now), 4);
  assert.equal(dueStep({ ...lead, followup_stopped_at: now }, now), null);
  assert.equal(dueStep({ ...lead, sales_status: "Converted" }, now), null);
  assert.equal(dueStep({ ...lead, sales_status: "Closed" }, now), null);
  assert.equal(dueStep({ ...lead, lead_status: "Inactive" }, now), null);
  assert.equal(dueStep({ ...lead, archived_at: now }, now), null);
  assert.equal(dueStep({ ...lead, followup_started_at: null }, now), null);
});

test("messages are Taglish, use first name and item, and carry no prices", () => {
  for (const step of [1, 2, 3, 4]) {
    for (const sales of ["Quotation Sent", "Contacted"]) {
      const text = followupMessage({ ...base, sales_status: sales }, step, "LED lights");
      assert.match(text, /^(Hi|Hello)( Maria)?!/);
      assert.doesNotMatch(text, /₱|PHP|\d+\s*\/\s*(cbm|kg)/i);
      assert.match(text, /KargoDoor PH$/);
    }
  }
  assert.match(followupMessage(base, 1, "LED lights"), /^Hello Maria! 😊 Kumusta po\? Nakita nyo na po yung quote\?/);
  assert.match(followupMessage({ ...base, sales_status: "Contacted" }, 1, ""), /inquiry niyo for your item\. Try nyo po yung calculator namin 🙂 https:\/\/kargodoorph\.com\/rates-calculator/);
  assert.match(followupMessage(base, 2, "LED lights"), /Sea quotation niyo for your LED lights\./);
  
  assert.match(followupMessage(base, 3), /All in Rates and No upfront fees po tayo, bayad lang po kapag dating ng package sa Malabon Warehouse/);
});

test("phone numbers become WhatsApp/SMS numbers", () => {
  assert.equal(intlPhone("0917 123 4567"), "639171234567");
  assert.equal(intlPhone("+63 917-123-4567"), "639171234567");
  assert.equal(intlPhone("9171234567"), "639171234567");
  assert.equal(intlPhone("12345"), "");
});

test("due list section has WhatsApp link, Sent and Replied buttons, escaped text", () => {
  const html = followupsSection([{ lead: { ...base, full_name: "<b>Maria</b>", followup_started_at: "2026-12-01T00:00:00Z" }, step: 1 }], { path: "/admin/leads", csrf: "c", canWrite: true, leadItem: () => "LED" });
  assert.match(html, /https:\/\/wa\.me\/639171234567\?text=Hello%20%3Cb%3EMaria/);
  assert.match(html, /value="followup-sent"/);
  assert.match(html, /value="followup-replied"/);
  assert.doesNotMatch(html, /<b>Maria<\/b>/);
  const readOnly = followupsSection([{ lead: { ...base, followup_started_at: "2026-12-01T00:00:00Z" }, step: 1 }], { path: "/admin/leads", csrf: "c", canWrite: false, leadItem: () => "" });
  assert.doesNotMatch(readOnly, /followup-sent/);
});

function d1(sql: DatabaseSync) {
  const prepare = (query: string) => {
    let args: unknown[] = [];
    return {
      bind(...v: unknown[]) { args = v; return this; },
      async all() { return { results: sql.prepare(query).all(...(args as never[])) }; },
      async first() { return sql.prepare(query).get(...(args as never[])) ?? null; },
      async run() { return { meta: sql.prepare(query).run(...(args as never[])) }; },
    };
  };
  return { prepare } as unknown as D1Database;
}

test("migration 0055 backfills contacted leads; due list skips existing customers", async () => {
  const sql = new DatabaseSync(":memory:");
  sql.exec("CREATE TABLE customers (id TEXT PRIMARY KEY, mobile TEXT NOT NULL)");
  sql.exec(readFileSync("migrations/admin/0020_leads.sql", "utf8"));
  sql.exec(readFileSync("migrations/admin/0021_lead_contact_and_lifecycle.sql", "utf8"));
  const insert = sql.prepare("INSERT INTO leads (id,lead_code,full_name,phone,service_type,cbm,weight_kg,estimated_rate,contacted_status,sales_status,consent,created_at,updated_at) VALUES (?,?,?,?,'Sea Freight',1,100,0,?,?,1,?,?)");
  insert.run("a", "L-A", "Quoted Person", "09171111111", "Yes", "Quotation Sent", "2026-11-20T00:00:00Z", "2026-11-20T00:00:00Z");
  insert.run("b", "L-B", "New Person", "09172222222", "No", "New", "2026-11-20T00:00:00Z", "2026-11-20T00:00:00Z");
  insert.run("c", "L-C", "Already Customer", "+63 917 333 3333", "Yes", "Contacted", "2026-11-20T00:00:00Z", "2026-11-20T00:00:00Z");
  insert.run("d", "L-D", "Converted Person", "09174444444", "Yes", "Converted", "2026-11-20T00:00:00Z", "2026-11-20T00:00:00Z");
  sql.prepare("INSERT INTO customers VALUES ('x','0917-333-3333')").run();
  const db = d1(sql);
  assert.deepEqual(await readDueFollowups(db, "2026-12-05T00:00:00Z"), []); // before migration: no crash
  sql.exec(readFileSync("migrations/admin/0055_lead_followups.sql", "utf8"));
  const started = sql.prepare("SELECT id FROM leads WHERE followup_started_at IS NOT NULL ORDER BY id").all().map(r => (r as { id: string }).id);
  assert.deepEqual(started, ["a", "c"]);
  const due = await readDueFollowups(db, "2026-12-05T00:00:00Z");
  assert.deepEqual(due.map(d => [d.lead.id, d.step]), [["a", 4]]);
});

test("saving a lead starts the clock on contact and restarts it on Quotation Sent", () => {
  const sql = new DatabaseSync(":memory:");
  sql.exec(readFileSync("migrations/admin/0020_leads.sql", "utf8"));
  sql.exec(readFileSync("migrations/admin/0021_lead_contact_and_lifecycle.sql", "utf8"));
  sql.exec(readFileSync("migrations/admin/0055_lead_followups.sql", "utf8"));
  sql.prepare("INSERT INTO leads (id,lead_code,full_name,phone,service_type,cbm,weight_kg,estimated_rate,contacted_status,sales_status,consent,created_at,updated_at) VALUES ('a','L-A','P','09171111111','Sea Freight',1,100,0,'No','New',1,'r0','r0')").run();
  const save = (c: string, s: string, now: string, rev: string) => sql.prepare(LEAD_SAVE_WITH_FOLLOWUP_SQL).run(...(leadSaveWithFollowupBinds({ contactedStatus: c, contactMethod: "WhatsApp", salesStatus: s, leadStatus: "Active", notes: null, now, id: "a", revision: rev }) as never[]));
  const row = () => sql.prepare("SELECT followup_started_at s, followup_step n, followup_stopped_at x FROM leads WHERE id='a'").get() as { s: string | null; n: number; x: string | null };
  save("No", "New", "t1", "r0");
  assert.equal(row().s, null); // not contacted yet: no clock
  save("Yes", "New", "t2", "t1");
  assert.equal(row().s, "t2");
  sql.exec("UPDATE leads SET followup_step=2, followup_stopped_at='t3'");
  save("Yes", "Contacted", "t4", "t2");
  assert.deepEqual({ ...row() }, { s: "t2", n: 2, x: "t3" }); // other edits keep the clock
  save("Yes", "Quotation Sent", "t5", "t4");
  assert.deepEqual({ ...row() }, { s: "t5", n: 0, x: null }); // quote sent: start over
  save("Yes", "Quotation Sent", "t6", "t5");
  assert.equal(row().s, "t5"); // saving again doesn't reset
});
