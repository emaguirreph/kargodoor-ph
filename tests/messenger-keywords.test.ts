import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { KEYWORD_RULES, OWN_METADATA, faqAnswerRule, isFaqButtonText, matchRules } from "../lib/messenger/keyword-replies";
import { handleWebhook, validSignature, type ReplyStore, type WebhookPayload } from "../lib/messenger/auto-reply";

const ids = (text: string) => matchRules(text).map((r) => r.id);
const PAGE = "1348315835021469";
const HOUR = 3600_000;

test("keywords match Taglish and English questions", () => {
  assert.deepEqual(ids("Magkano po?"), ["price"]);
  assert.deepEqual(ids("HM po shipping"), ["price"]);
  assert.deepEqual(ids("presyo per box?"), ["price"]);
  assert.deepEqual(ids("may minimum po ba?"), ["minimum"]);
  assert.deepEqual(ids("Gaano katagal bago dumating?"), ["how_long"]);
  assert.deepEqual(ids("how long is sea shipping"), ["how_long"]);
  assert.deepEqual(ids("Paano mag-ship from China?"), ["how_to_ship"]);
  assert.deepEqual(ids("saan po warehouse nyo"), ["warehouse"]);
  assert.deepEqual(ids("paano mag book?"), ["book"]);
  assert.deepEqual(ids("Nasaan na po yung cargo ko KDSEA-827479"), ["track"]);
  assert.deepEqual(ids("magkano and how long?"), ["price", "how_long"]);
});

test("keywords need whole words", () => {
  assert.deepEqual(ids("hmm okay"), []);
  assert.deepEqual(ids("thank you po!"), []);
  assert.deepEqual(ids("separate po ba ang delivery"), []); // "rate" inside "separate"
  assert.deepEqual(ids("Hello"), []);
});

test("the price answer lists every package rate, same as the website FAQ", () => {
  const price = KEYWORD_RULES.find((r) => r.id === "price")!.reply;
  for (const rate of ["₱250", "₱750", "₱1,499", "₱9,500 per CBM", "₱1,700", "₱8,999 per CBM", "₱23 per kg", "₱500 per kg", "kargodoorph.com/rates-calculator"]) assert.ok(price.includes(rate), rate);
  for (const r of KEYWORD_RULES) {
    assert.ok(r.reply.length < 2000, r.id); // Messenger text limit
    assert.doesNotMatch(r.reply, /7,?999/, r.id);
  }
});

test("FAQ button taps and FAQ answers are recognised", () => {
  assert.equal(isFaqButtonText("Magkano ang shipping?"), true);
  assert.equal(isFaqButtonText("magkano ang shipping papuntang cebu?"), false);
  // Business Suite formats the answer on one line with bullets.
  assert.equal(faqAnswerRule("Hello po! From China to Manila: • Sea: 3–5 weeks • Air: 5–7 days • FREE delivery for 2 CBM and up within 20 km."), "how_long");
  assert.equal(faqAnswerRule("1. Create an account with Kargodoorph.com 2. Click Book a shipment 3. Make sure"), "book");
  assert.equal(faqAnswerRule("• Wala po! Kahit 1 small box, from ₱250 via sea"), "minimum");
  for (const r of KEYWORD_RULES) assert.equal(faqAnswerRule(r.reply), r.id);
  // Wording found in Business Suite on Dec 23 2026.
  assert.equal(isFaqButtonText("Shipping Rates"), true);
  assert.equal(faqAnswerRule("• Sea: small boxes Starts at ₱250\n• Bigger cargo: Starts at ₱8999 per CBM\n• Air: ₱500/kg"), "price");
  assert.equal(faqAnswerRule("• Wala po! Kahit 1 small box, pwede po. • Starts at ₱250 via air"), "minimum");
  assert.equal(faqAnswerRule("Hello po! From China Warehouse to Manila Warehouse: • Sea: 3–5 weeks • Air: 5–7 days"), "how_long");
  assert.equal(faqAnswerRule("You can track your cargo: • kargodoorph.com/track • Or send dito ang tracking number, kami na mag-check"), "track");
  assert.equal(faqAnswerRule("Salamat po!"), null);
});

test("signature check", async () => {
  const body = '{"object":"page"}';
  const sig = "sha256=" + createHmac("sha256", "secret123").update(body).digest("hex");
  assert.equal(await validSignature(body, sig, "secret123"), true);
  assert.equal(await validSignature(body, sig, "other"), false);
  assert.equal(await validSignature(body + " ", sig, "secret123"), false);
  assert.equal(await validSignature(body, null, "secret123"), false);
  assert.equal(await validSignature(body, sig, ""), false);
});

// ---------- handler with an in-memory store ----------

function memoryStore(enabled = true) {
  const seen = new Set<string>();
  const threads = new Map<string, { admin: number | null; customer: number | null }>();
  const sends = new Map<string, { at: number; source: "bot" | "faq" }>();
  const logs: { rule: string; ok: boolean; result: string }[] = [];
  const store: ReplyStore = {
    enabled: async () => enabled,
    firstTime: async (mid) => (seen.has(mid) ? false : (seen.add(mid), true)),
    thread: async (p, u) => ({ lastAdminAt: threads.get(`${p}|${u}`)?.admin ?? null, lastCustomerAt: threads.get(`${p}|${u}`)?.customer ?? null }),
    noteCustomer: async (p, u, at) => { threads.set(`${p}|${u}`, { admin: threads.get(`${p}|${u}`)?.admin ?? null, customer: at }); },
    noteAdmin: async (p, u, at) => { threads.set(`${p}|${u}`, { customer: threads.get(`${p}|${u}`)?.customer ?? null, admin: at }); },
    lastSent: async (p, u, r) => sends.get(`${p}|${u}|${r}`)?.at ?? null,
    sentSince: async (p, u, since) => [...sends.entries()].filter(([k, v]) => k.startsWith(`${p}|${u}|`) && v.source === "bot" && v.at > since).length,
    claim: async (p, u, r, at, source) => {
      const k = `${p}|${u}|${r}`, cur = sends.get(k);
      if (source === "bot" && cur && cur.at > at - 24 * HOUR) return false;
      sends.set(k, { at, source });
      return true;
    },
    release: async (p, u, r, at) => { const k = `${p}|${u}|${r}`; if (sends.get(k)?.at === at) sends.delete(k); },
    log: async (row) => { logs.push(row); },
  };
  return { store, logs, sends };
}

let midN = 0;
const customer = (text: string, opts: { psid?: string; at?: number; quick?: boolean } = {}): WebhookPayload => ({
  object: "page",
  entry: [{ id: PAGE, messaging: [{ sender: { id: opts.psid ?? "u1" }, recipient: { id: PAGE }, timestamp: opts.at ?? 0, message: { mid: `m${++midN}`, text, ...(opts.quick ? { quick_reply: { payload: "x" } } : {}) } }] }],
});
const echo = (text: string, opts: { psid?: string; at?: number; app?: string; metadata?: string } = {}): WebhookPayload => ({
  object: "page",
  entry: [{ id: PAGE, messaging: [{ sender: { id: PAGE }, recipient: { id: opts.psid ?? "u1" }, timestamp: opts.at ?? 0, message: { mid: `e${++midN}`, text, is_echo: true, app_id: opts.app, metadata: opts.metadata } }] }],
});

function setup(enabled = true) {
  const mem = memoryStore(enabled);
  let clock = 1_000_000_000_000;
  const sent: { psid: string; text: string }[] = [];
  const deps = {
    store: mem.store,
    send: async (_p: string, psid: string, text: string) => { sent.push({ psid, text }); return { ok: true as const }; },
    appId: "1448551843508893",
    now: () => clock,
  };
  return { ...mem, deps, sent, tick: (ms: number) => { clock += ms; }, now: () => clock };
}

test("answers a keyword once per chat per 24 hours", async () => {
  const s = setup();
  await handleWebhook(customer("magkano po?", { at: s.now() }), s.deps);
  assert.equal(s.sent.length, 1);
  assert.match(s.sent[0].text, /KD Mini, up to 0.01 CBM/);
  s.tick(HOUR);
  await handleWebhook(customer("magkano po ulit?", { at: s.now() }), s.deps);
  assert.equal(s.sent.length, 1, "same keyword within 24h is not repeated");
  await handleWebhook(customer("magkano?", { psid: "u2", at: s.now() }), s.deps);
  assert.equal(s.sent.length, 2, "another customer still gets it");
  s.tick(24 * HOUR);
  await handleWebhook(customer("magkano?", { at: s.now() }), s.deps);
  assert.equal(s.sent.length, 3, "after the window it answers again");
});

test("at most 2 answers per message and 3 per chat", async () => {
  const s = setup();
  await handleWebhook(customer("magkano, may minimum ba, gaano katagal?", { at: s.now() }), s.deps);
  assert.equal(s.sent.length, 2);
  await handleWebhook(customer("paano mag ship? saan warehouse?", { at: s.now() }), s.deps);
  assert.equal(s.sent.length, 3);
});

test("staff reply pauses keyword answers for 6 hours", async () => {
  const s = setup();
  await handleWebhook(echo("Hi po! Ano pong item?", { at: s.now(), app: "263902037430900" }), s.deps);
  s.tick(HOUR);
  await handleWebhook(customer("magkano?", { at: s.now() }), s.deps);
  assert.equal(s.sent.length, 0);
  s.tick(6 * HOUR);
  await handleWebhook(customer("magkano?", { at: s.now() }), s.deps);
  assert.equal(s.sent.length, 1);
});

test("an automatic Business Suite message with any wording does not pause the answers", async () => {
  const s = setup();
  // Normal order: the customer writes, the automation answers 2 seconds later (new wording, then a picture).
  await handleWebhook(customer("hello", { at: s.now() }), s.deps);
  await handleWebhook(echo("Some new greeting nobody told us about", { at: s.now() + 2000 }), s.deps);
  await handleWebhook(echo("", { at: s.now() + 3000 }), s.deps);
  s.tick(60_000);
  await handleWebhook(customer("magkano?", { at: s.now() }), s.deps);
  assert.equal(s.sent.length, 1);
  // The automation's echo arrives before the customer's message.
  await handleWebhook(echo("Another automatic text", { psid: "u9", at: s.now() + 1000 }), s.deps);
  await handleWebhook(customer("magkano?", { psid: "u9", at: s.now() }), s.deps);
  assert.equal(s.sent.length, 2);
  // A person who answers a minute later still pauses it.
  await handleWebhook(echo("Hi po, ano pong item?", { at: s.now() + 60_000 }), s.deps);
  s.tick(HOUR);
  await handleWebhook(customer("gaano katagal?", { at: s.now() }), s.deps);
  assert.equal(s.sent.length, 2);
});

test("greetings, our own echoes and Meta FAQ answers do not count as staff", async () => {
  const s = setup();
  await handleWebhook(echo("Hello po! Juan! 👋 For a Quick Quote po: Use our calculator: https://kargodoorph.com/rates-calculator", { at: s.now() }), s.deps);
  await handleWebhook(echo("Magkano ang shipping? …", { at: s.now(), metadata: OWN_METADATA }), s.deps);
  await handleWebhook(echo("x", { at: s.now(), app: "1448551843508893" }), s.deps);
  // Meta's FAQ answered "how long": that topic counts as answered.
  await handleWebhook(echo("Hello po! From China to Manila: • Sea: 3–5 weeks • Air: 5–7 days • FREE delivery for 2 CBM and up within 20 km.", { at: s.now() }), s.deps);
  await handleWebhook(customer("magkano and gaano katagal?", { at: s.now() }), s.deps);
  assert.deepEqual(s.sent.map((m) => m.text.split("\n")[0]), ["Hello po! Thank you for your interest. Here are our rates:"]);
});

test("skips FAQ button taps, duplicates, Instagram and when turned off", async () => {
  const s = setup();
  await handleWebhook(customer("Magkano ang shipping?", { at: s.now() }), s.deps);
  await handleWebhook(customer("magkano", { at: s.now(), quick: true }), s.deps);
  const dup = customer("gaano katagal po ang air?", { at: s.now() });
  await handleWebhook(dup, s.deps);
  await handleWebhook(dup, s.deps);
  await handleWebhook({ ...customer("magkano"), object: "instagram" }, s.deps);
  assert.equal(s.sent.length, 1);
  assert.match(s.sent[0].text, /3–5 weeks/);

  const off = setup(false);
  await handleWebhook(customer("magkano?", { at: off.now() }), off.deps);
  assert.equal(off.sent.length, 0);
});

test("a failed send frees the keyword so it can be tried again", async () => {
  const s = setup();
  let fail = true;
  const deps = { ...s.deps, send: async () => (fail ? { ok: false as const, error: "boom" } : { ok: true as const }) };
  await handleWebhook(customer("magkano?", { at: s.now() }), deps);
  assert.equal(s.logs[0].ok, false);
  fail = false;
  await handleWebhook(customer("magkano?", { at: s.now() }), deps);
  assert.equal(s.logs[1].ok, true);
});
