import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import type { D1Database } from "@cloudflare/workers-types";
import { followupMessage } from "../lib/admin/lead-followups";
import { handleWebhook, type WebhookPayload } from "../lib/messenger/auto-reply";
import { d1ReplyStore } from "../lib/messenger/d1-store";
import { MAX_MESSAGES_PER_LEAD, findEmail, findMobile, firstChatMessages, isStopRequest, readLeadChat, saveMessengerLead, setLeadsEnabled, startsInquiry, stopFollowups } from "../lib/messenger/leads";
import { runNudges, setNudgeEnabled } from "../lib/messenger/nudge";

const PAGE = "1348315835021469", T0 = Date.parse("2026-12-23T04:00:00Z"), HOUR = 3600_000;

function setup() {
  const sql = new DatabaseSync(":memory:");
  for (const file of ["0020_leads", "0021_lead_contact_and_lifecycle", "0054_messenger_keyword_replies", "0055_lead_followups", "0061_messenger_leads"])
    sql.exec(readFileSync(`migrations/admin/${file}.sql`, "utf8"));
  // Only the new table of 0059; the rest of that file changes quotations, which are not needed here.
  sql.exec(readFileSync("migrations/admin/0059_inquiry_sources.sql", "utf8").split("-- Which lead")[0]);
  type Statement = { run(): Promise<{ meta: unknown }> };
  const db = {
    prepare(query: string) {
      let args: unknown[] = [];
      return {
        bind(...v: unknown[]) { args = v; return this; },
        async all() { return { results: sql.prepare(query).all(...(args as never[])) }; },
        async first() { return sql.prepare(query).get(...(args as never[])) ?? null; },
        async run() { return { meta: sql.prepare(query).run(...(args as never[])) }; },
      };
    },
    // One transaction in D1: nothing else runs between the statements.
    batch: (statements: Statement[]) => Promise.all(statements.map((s) => s.run())),
  } as unknown as D1Database;
  let mid = 0, name: string | null = "Maria Santos";
  const sent: string[] = [];
  const say = (text: string | undefined, opts: { psid?: string; at?: number; message?: object } = {}) => handleWebhook({
    object: "page", entry: [{ id: PAGE, messaging: [{ sender: { id: opts.psid ?? "7001234" }, recipient: { id: PAGE }, timestamp: opts.at ?? T0, message: { mid: `m${++mid}`, text, ...opts.message } }] }],
  } as WebhookPayload, {
    store: d1ReplyStore(db), send: async (_page, _psid, body) => { sent.push(body); return { ok: true }; }, now: () => opts.at ?? T0,
    saveLead: (message) => saveMessengerLead(db, message, async () => name),
    stop: (pageId, psid, at) => stopFollowups(db, pageId, psid, at),
  });
  const leads = () => sql.prepare("SELECT * FROM leads ORDER BY lead_code").all() as Record<string, unknown>[];
  return { sql, db, say, sent, leads, setName: (value: string | null) => { name = value; } };
}

test("off by default: no lead is made", async () => {
  const s = setup();
  await s.say("magkano po shipping?");
  assert.equal(s.leads().length, 0);
});

test("a new chat makes one lead, and later messages fill in the mobile and email", async () => {
  const s = setup();
  await setLeadsEnabled(s.db, true);
  await s.say("Hi po, magkano po 2 boxes ng shoes?");
  await s.say("eto number ko 0917-123-4567", { at: T0 + 1000 });
  await s.say("email: Maria@Example.com, or 09998887777", { at: T0 + 2000 });
  const [lead, ...rest] = s.leads();
  assert.equal(rest.length, 0);
  assert.equal(lead.lead_code, "KD-LEAD-000001");
  assert.equal(lead.full_name, "Maria Santos");
  assert.equal(lead.phone, "09171234567", "the first number stays");
  assert.equal(lead.email, "maria@example.com");
  assert.equal(lead.source, "Messenger");
  assert.equal(lead.contacted_status, "No");
  assert.equal(lead.updated_at, lead.created_at, "a lead open in admin can still be saved");
  assert.equal((s.sql.prepare("SELECT channel FROM inquiry_sources WHERE record_id=?").get(String(lead.id)) as { channel: string }).channel, "Messenger");
  const chat = await readLeadChat(s.db, String(lead.id));
  assert.equal(chat?.pageId, PAGE);
  assert.deepEqual(chat?.messages.map((m) => m.body), ["Hi po, magkano po 2 boxes ng shoes?", "eto number ko 0917-123-4567", "email: Maria@Example.com, or 09998887777"]);
  assert.equal((await firstChatMessages(s.db, "")).get(String(lead.id)), "Hi po, magkano po 2 boxes ng shoes?");
  await s.say("paano po mag ship?", { psid: "7005678" });
  assert.deepEqual(s.leads().map((l) => l.lead_code), ["KD-LEAD-000001", "KD-LEAD-000002"]);
});

test("two first messages at once still make one lead", async () => {
  const s = setup();
  await setLeadsEnabled(s.db, true);
  await Promise.all([s.say("hello po"), s.say("magkano po?")]);
  assert.equal(s.leads().length, 1);
  assert.equal((s.sql.prepare("SELECT COUNT(*) n FROM messenger_lead_messages").get() as { n: number }).n, 2);
});

test("tracking questions, thank-yous and stickers don't make a lead; a photo and an FAQ tap do", async () => {
  const s = setup();
  await setLeadsEnabled(s.db, true);
  await s.say("track KDSEA-123456");
  await s.say("Salamat po!");
  await s.say(undefined, { message: { attachments: [{ type: "image", payload: { sticker_id: 369239263222822 } }] } });
  assert.equal(s.leads().length, 0);
  await s.say(undefined, { psid: "7000001", message: { attachments: [{ type: "image", payload: { url: "https://example.com/a.jpg" } }] } });
  await s.say("Magkano ang shipping?", { psid: "7000002" });
  assert.equal(s.leads().length, 2);
  assert.equal(startsInquiry("track my order, and how much for a new box?"), true);
});

test("no name from Facebook: a placeholder, replaced once the name is available", async () => {
  const s = setup();
  await setLeadsEnabled(s.db, true);
  s.setName(null);
  await s.say("hm po sea");
  assert.equal(s.leads()[0].full_name, "Messenger customer 1234");
  assert.match(followupMessage({ ...s.leads()[0], sales_status: "Quotation Sent" }, 1), /^Hello po! /);
  s.setName("Ana Cruz");
  await s.say("shoes po");
  assert.equal(s.leads()[0].full_name, "Ana Cruz");
});

test("a chat from an ad is counted under Facebook Ads", async () => {
  const s = setup();
  await setLeadsEnabled(s.db, true);
  await s.say("interested po", { message: { referral: { source: "ADS" } } });
  assert.equal((s.sql.prepare("SELECT channel FROM inquiry_sources").get() as { channel: string }).channel, "Facebook Ads");
});

test("only the first messages are kept, and deleting the lead deletes the chat", async () => {
  const s = setup();
  await setLeadsEnabled(s.db, true);
  for (let i = 0; i < MAX_MESSAGES_PER_LEAD + 5; i++) await s.say(`question ${i}`);
  const count = () => (s.sql.prepare("SELECT COUNT(*) n FROM messenger_lead_messages").get() as { n: number }).n;
  assert.equal(count(), MAX_MESSAGES_PER_LEAD);
  s.sql.exec("DELETE FROM leads");
  assert.equal(count(), 0);
  assert.equal((s.sql.prepare("SELECT COUNT(*) n FROM messenger_leads").get() as { n: number }).n, 0);
});

test("STOP ends the follow-up message and the lead's reminders, and gets no reply", async () => {
  const s = setup();
  await setLeadsEnabled(s.db, true);
  await setNudgeEnabled(s.db, true);
  await s.say("magkano po?");
  await s.say("STOP", { at: T0 + 1000 });
  await s.say("ano po ulit address nyo", { psid: "7009999", at: T0 + 1000 });
  const nudged: string[] = [];
  await runNudges(s.db, async (_p, psid) => { nudged.push(psid); return { ok: true }; }, T0 + 20 * HOUR);
  assert.deepEqual(nudged, ["7009999"]);
  assert.equal(s.leads()[0].followup_stop_reason, "Asked us to stop");
  assert.equal(isStopRequest("Stop po."), true);
  assert.equal(isStopRequest("may stop over po ba?"), false);
});

test("a failure while saving the lead does not stop the automatic answer", async () => {
  const s = setup();
  s.sql.exec("INSERT INTO messenger_settings (key,value) VALUES ('keyword_replies','on'),('messenger_leads','on'); DROP TABLE messenger_lead_messages");
  await s.say("magkano po?");
  assert.equal(s.sent.length, 1);
});

test("finds Philippine mobiles and emails, not tracking numbers", () => {
  assert.equal(findMobile("+63 919 932 3077"), "09199323077");
  assert.equal(findMobile("call 09171234567 po"), "09171234567");
  assert.equal(findMobile("tracking 7730917123456789"), "");
  assert.equal(findMobile("KDSEA-827479"), "");
  assert.equal(findEmail("a.b@shop.com.ph."), "a.b@shop.com.ph");
  assert.equal(findEmail("no email"), "");
});
