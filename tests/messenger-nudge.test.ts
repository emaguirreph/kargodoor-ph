import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import type { D1Database } from "@cloudflare/workers-types";
import { NUDGE_TEXT, runNudges, setNudgeEnabled } from "../lib/messenger/nudge";

function setup() {
  const sql = new DatabaseSync(":memory:");
  sql.exec(readFileSync("migrations/admin/0020_leads.sql", "utf8"));
  sql.exec(readFileSync("migrations/admin/0021_lead_contact_and_lifecycle.sql", "utf8"));
  sql.exec(readFileSync("migrations/admin/0054_messenger_keyword_replies.sql", "utf8"));
  sql.exec(readFileSync("migrations/admin/0055_lead_followups.sql", "utf8"));
  sql.exec(readFileSync("migrations/admin/0061_messenger_leads.sql", "utf8"));
  const prepare = (query: string) => {
    let args: unknown[] = [];
    return {
      bind(...v: unknown[]) { args = v; return this; },
      async all() { return { results: sql.prepare(query).all(...(args as never[])) }; },
      async first() { return sql.prepare(query).get(...(args as never[])) ?? null; },
      async run() { return { meta: sql.prepare(query).run(...(args as never[])) }; },
    };
  };
  return { sql, db: { prepare } as unknown as D1Database };
}
const H = 3600_000;
// 2026-12-05 12:00 Manila = 04:00Z
const NOON = Date.parse("2026-12-05T04:00:00Z");

test("nudge goes once to chats quiet for 18-23.5 h, never twice, not at night, not when off", async () => {
  const { sql, db } = setup();
  const thread = sql.prepare("INSERT INTO messenger_threads (page_id, psid, last_customer_at, last_admin_at) VALUES ('P', ?, ?, ?)");
  thread.run("due", NOON - 20 * H, null);
  thread.run("staff-replied-after", NOON - 20 * H, NOON - 19 * H); // staff answered, customer quiet: still nudge
  thread.run("staff-just-wrote", NOON - 20 * H, NOON - 1 * H); // conversation going on: skip
  thread.run("too-new", NOON - 5 * H, null);
  thread.run("too-old", NOON - 24 * H, null); // outside Meta's 24 h window
  const sent: string[] = [];
  const send = async (_p: string, psid: string, text: string) => { sent.push(psid); assert.equal(text, NUDGE_TEXT); return { ok: true as const }; };

  assert.deepEqual(await runNudges(db, send, NOON), { sent: 0, failed: 0, skipped: "off" });
  await setNudgeEnabled(db, true);
  assert.equal((await runNudges(db, send, Date.parse("2026-12-05T15:00:00Z"))).skipped, "night"); // 11 PM Manila
  assert.deepEqual(await runNudges(db, send, NOON), { sent: 2, failed: 0 });
  assert.deepEqual(sent.sort(), ["due", "staff-replied-after"]);
  // Next cron run: already nudged for that message.
  assert.deepEqual(await runNudges(db, send, NOON + 15 * 60_000), { sent: 0, failed: 0 });
  // Customer writes again next day and goes quiet: still within 7 days → no second nudge.
  sql.prepare("UPDATE messenger_threads SET last_customer_at=? WHERE psid='due'").run(NOON + 2 * 24 * H);
  assert.deepEqual(await runNudges(db, send, NOON + 2 * 24 * H + 20 * H), { sent: 0, failed: 0 });
  // 8 days later it can nudge again.
  sql.prepare("UPDATE messenger_threads SET last_customer_at=? WHERE psid='due'").run(NOON + 8 * 24 * H);
  assert.deepEqual(await runNudges(db, send, NOON + 8 * 24 * H + 20 * H), { sent: 1, failed: 0 });
  const log = sql.prepare("SELECT COUNT(*) n FROM messenger_reply_log WHERE rule='nudge' AND ok=1").get() as { n: number };
  assert.equal(log.n, 3);
});

test("a failed send is logged and the text has no price", async () => {
  const { sql, db } = setup();
  await setNudgeEnabled(db, true);
  sql.prepare("INSERT INTO messenger_threads (page_id, psid, last_customer_at) VALUES ('P','x',?)").run(NOON - 20 * H);
  assert.deepEqual(await runNudges(db, async () => ({ ok: false as const, error: "(#10) outside window" }), NOON), { sent: 0, failed: 1 });
  assert.match(String((sql.prepare("SELECT result FROM messenger_reply_log").get() as { result: string }).result), /outside window/);
  assert.doesNotMatch(NUDGE_TEXT, /₱|\d+\s*\/\s*(cbm|kg)/i);
  assert.match(NUDGE_TEXT, /No Upfront Fees - Pay upon Release lang po\./);
});

test("before migration 0054/0055 the cron does nothing", async () => {
  const sql = new DatabaseSync(":memory:");
  const db = { prepare: (q: string) => ({ bind() { return this; }, async first() { return sql.prepare(q).get(); } }) } as unknown as D1Database;
  assert.equal((await runNudges(db, async () => ({ ok: true as const }), NOON)).skipped, "no tables");
});
