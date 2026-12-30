import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import type { D1Database } from "@cloudflare/workers-types";
import type { SendEmail } from "../lib/admin/email-verification";
import { followupEmail, inquiryEmail, LEAD_ARTICLES, leadEmailStatus, MAX_LEAD_EMAILS_PER_DAY, runLeadFollowupEmails, sendInquiryEmail, sendLeadMessageOnce, type LeadForEmail } from "../lib/leads/lead-emails";

const DAY = 24 * 3600_000;
const NOON = Date.parse("2026-12-22T04:00:00Z"); // 12:00 Manila

function setup(withTable = true) {
  const sql = new DatabaseSync(":memory:");
  for (const file of ["0020_leads", "0021_lead_contact_and_lifecycle", "0055_lead_followups", ...(withTable ? ["0057_lead_emails"] : [])])
    sql.exec(readFileSync(`migrations/admin/${file}.sql`, "utf8"));
  sql.exec("CREATE TABLE customers (mobile TEXT, email TEXT)");
  const prepare = (query: string) => {
    let args: unknown[] = [];
    return {
      bind(...v: unknown[]) { args = v; return this; },
      async all() { return { results: sql.prepare(query).all(...(args as never[])) }; },
      async first() { return sql.prepare(query).get(...(args as never[])) ?? null; },
      async run() { return { meta: sql.prepare(query).run(...(args as never[])) }; },
    };
  };
  let n = 0;
  const lead = (id: string, email: string | null, at = NOON, phone = "Not given") =>
    sql.prepare(`INSERT INTO leads (id,lead_code,full_name,phone,email,service_type,cbm,weight_kg,estimated_rate,source,notes,consent,created_at,updated_at)
      VALUES (?,?,'Maria Santos',?,?,'Sea Freight',0.5,60,475000,'Website Calculator','Item: Phone cases',1,?,?)`).run(id, `L${++n}`, phone, email, new Date(at).toISOString(), "x");
  const sent: Parameters<SendEmail>[0][] = [];
  const send: SendEmail = async (message) => { sent.push(message); };
  return { sql, db: { prepare } as unknown as D1Database, lead, sent, send };
}

test("inquiry email goes once, from hello@, replies to the Gmail inbox", async () => {
  const { db, lead, sent, send } = setup();
  lead("a", "Maria@Example.com"); lead("none", null);
  assert.equal(await sendInquiryEmail(db, "a", send, NOON), "sent");
  assert.equal(await sendInquiryEmail(db, "a", send, NOON), "skipped");
  assert.equal(await sendInquiryEmail(db, "none", send, NOON), "skipped");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, "maria@example.com");
  assert.equal(sent[0].from, "KargoDoor PH <hello@kargodoorph.com>");
  assert.equal(sent[0].replyTo, "kargodoorph@gmail.com");
  assert.match(sent[0].text, /Item: Phone cases[\s\S]*Estimated Shipping Fee: ₱4,750[\s\S]*💚💙 KargoDoor PH$/);
  assert.deepEqual(await leadEmailStatus(db, "a"), ["Inquiry email: sent 2026-12-22"]);
});

test("limits: 2 a day per address, and a daily total", async () => {
  const { db, lead, sent, send } = setup();
  for (const id of ["a", "b", "c"]) { lead(id, "same@x.com"); await sendInquiryEmail(db, id, send, NOON); }
  assert.equal(sent.length, 2);
  for (let i = 0; i < MAX_LEAD_EMAILS_PER_DAY; i++) { lead(`n${i}`, `n${i}@x.com`); await sendInquiryEmail(db, `n${i}`, send, NOON); }
  assert.equal(sent.length, MAX_LEAD_EMAILS_PER_DAY);
});

test("day 3 follow-up: only open leads, daytime, once; stop rules hold", async () => {
  const { sql, db, lead, sent, send } = setup();
  const ids = ["open", "quoted", "converted", "closed", "inactive", "archived", "replied", "manual2", "custmail", "custphone"];
  for (const id of ids) { lead(id, `${id}@x.com`, NOON, id === "custphone" ? "0917 123 4567" : "Not given"); await sendInquiryEmail(db, id, send, NOON); }
  lead("old", "old@x.com", NOON - 30 * DAY); // from before this feature: no first email, no follow-up
  lead("twice1", "twice@x.com", NOON); await sendInquiryEmail(db, "twice1", send, NOON);
  lead("twice2", "twice@x.com", NOON + 1000); await sendInquiryEmail(db, "twice2", send, NOON + 1000);
  const set = (id: string, change: string) => sql.exec(`UPDATE leads SET ${change} WHERE id='${id}'`);
  set("quoted", "sales_status='Quotation Sent'"); set("converted", "sales_status='Converted'"); set("closed", "sales_status='Closed'");
  set("inactive", "lead_status='Inactive'"); set("archived", "archived_at='x'"); set("replied", "followup_stopped_at='x'"); set("manual2", "followup_step=2");
  sql.exec("INSERT INTO customers VALUES ('+639171234567',''),('','CustMail@x.com')");
  sent.length = 0;
  assert.deepEqual(await runLeadFollowupEmails(db, send, NOON + 3 * DAY - 60_000), { sent: 0, failed: 0 });
  assert.equal((await runLeadFollowupEmails(db, send, NOON + 3.5 * DAY)).skipped, "night");
  assert.deepEqual(await runLeadFollowupEmails(db, send, NOON + 3 * DAY + 60_000), { sent: 2, failed: 0 });
  assert.deepEqual(sent.map((m) => m.to).sort(), ["open@x.com", "twice@x.com"]);
  assert.deepEqual(await runLeadFollowupEmails(db, send, NOON + 3 * DAY + 900_000), { sent: 0, failed: 0 });
});

test("a failed first email is recorded, gets no follow-up; no table means nothing sends", async () => {
  const { db, lead, sent, send } = setup();
  lead("a", "a@x.com");
  assert.equal(await sendInquiryEmail(db, "a", async () => { throw new Error("boom"); }, NOON), "failed");
  assert.deepEqual(await runLeadFollowupEmails(db, send, NOON + 3 * DAY + 60_000), { sent: 0, failed: 0 });
  const bare = setup(false);
  bare.lead("a", "a@x.com");
  assert.equal(await sendInquiryEmail(bare.db, "a", bare.send, NOON), "skipped");
  assert.equal((await runLeadFollowupEmails(bare.db, bare.send, NOON)).skipped, "no tables");
  assert.equal(sent.length + bare.sent.length, 0);
});

test("text typed by the visitor can't add links or HTML", () => {
  const lead = { id: "a", full_name: "<b>evil.com</b> Win https://bad.example/x", email: "a@x.com", service_type: "Air Freight", cbm: 0.1, weight_kg: 5, estimated_rate: 250000, source: "Website Calculator", notes: "Item: <img src=x> www.bad.example/free cases · CBM not given (estimated from weight)" } as LeadForEmail;
  for (const mail of [inquiryEmail(lead), followupEmail(lead)]) {
    assert.doesNotMatch(mail.html + mail.text + mail.subject, /bad\.example|evil\.com/);
    assert.doesNotMatch(mail.html, /<img|<b>/);
  }
  assert.doesNotMatch(inquiryEmail(lead).text, /Volume/);
  const sourcing = inquiryEmail({ ...lead, source: "Sourcing Inquiry", notes: "SOURCING INQUIRY (no shipping size yet) · Item: Tumblers · Type: Sample first · Qty: 200" });
  assert.match(sourcing.text, /Product: Tumblers\n• Request: Sample first\n• Quantity: 200/);
  assert.doesNotMatch(sourcing.text, /₱|CBM/);
});

test("each email links one article that is really on the site", () => {
  const source = readFileSync("lib/insights.ts", "utf8") + readFileSync("lib/insights-guides.ts", "utf8");
  for (const { slug, title } of Object.values(LEAD_ARTICLES)) assert.ok(source.includes(`slug: "${slug}",\n    title: "${title}"`), slug);
  const lead = { id: "a", full_name: "Maria", email: "a@x.com", service_type: "Sea Freight", cbm: 0.5, weight_kg: 60, estimated_rate: 475000, source: "Website Calculator", notes: "Item: Phone cases" } as LeadForEmail;
  for (const l of [lead, { ...lead, service_type: "Air Freight" }, { ...lead, source: "Sourcing Inquiry" }])
    for (const mail of [inquiryEmail(l), followupEmail(l)]) assert.equal(mail.html.match(/\/insights\//g)?.length, 1);
});

test("every email asks them to sign up and to contact us first about sensitive cargo", () => {
  const lead = { id: "a", full_name: "Maria", email: "a@x.com", service_type: "Sea Freight", cbm: 0.5, weight_kg: 60, estimated_rate: 475000, source: "Website Calculator", notes: "Item: Phone cases" } as LeadForEmail;
  for (const l of [lead, { ...lead, source: "Sourcing Inquiry" }])
    for (const mail of [inquiryEmail(l), followupEmail(l)]) {
      assert.match(mail.html, /href="https:\/\/kargodoorph\.com\/customer\/signup"/);
      assert.match(mail.text, /contact us first/i);
      assert.match(mail.text, /fake goods/i);
      assert.match(mail.html, /wa\.me\/639199323077[\s\S]*0919 932 3077[\s\S]*m\.me\/KargoDoorPH/);
    }
  const flagged = (item: string) => /may need our approval first/.test(inquiryEmail({ ...lead, notes: `Item: ${item}` }).text);
  for (const item of ["Power banks", "Cellphones", "Perfume", "Sewing machine", "Vitamins"]) assert.ok(flagged(item), item);
  for (const item of ["Phone cases", "Shirts", "Bags"]) assert.ok(!flagged(item), item);
});

test("the day 3 email never repeats an old price for phones, sensitive or prohibited items", () => {
  const lead = { id: "a", full_name: "Maria", email: "a@x.com", service_type: "Air Freight", cbm: 0.01, weight_kg: 1, estimated_rate: 53000, source: "Website Calculator", notes: "Item: Phone cases" } as LeadForEmail;
  assert.match(followupEmail(lead).text, /Your estimate was ₱530\./);
  for (const item of ["iPhone 15", "Perfume", "Vape"]) {
    const { text, html } = followupEmail({ ...lead, notes: `Item: ${item}` });
    assert.doesNotMatch(text + html, /₱/, item);
    assert.match(text, /needs special handling, so please message us for your quote/, item);
  }
});

test("emails sent by hand never cause or repeat a day 3 email", async () => {
  const { db, lead, sent, send } = setup();
  const byHand = async (id: string, key: "initial" | "follow-up" | "check-in") => sendLeadMessageOnce(db, id, key, `${id}@x.com`, async () => {}, NOON);
  for (const id of ["old", "handfollow", "handcheck", "plain"]) lead(id, `${id}@x.com`);
  await byHand("old", "initial");
  for (const id of ["handfollow", "handcheck", "plain"]) await sendInquiryEmail(db, id, send, NOON);
  await byHand("handfollow", "follow-up"); await byHand("handcheck", "check-in");
  sent.length = 0;
  await runLeadFollowupEmails(db, send, NOON + 3 * DAY);
  assert.deepEqual(sent.map((m) => m.to), ["plain@x.com"]);
  assert.equal(await byHand("plain", "follow-up"), false);
});
