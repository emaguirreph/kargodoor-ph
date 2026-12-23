// Messenger webhook handling for keyword auto-replies. No Cloudflare or Next.js imports here,
// so the logic can be tested with an in-memory store (tests/messenger-keywords.test.ts).
import {
  ADMIN_QUIET_HOURS, AUTOMATION_ECHO_MS, KEYWORD_RULES, KEYWORD_WINDOW_HOURS, MAX_REPLIES_PER_CHAT, MAX_REPLIES_PER_MESSAGE, OWN_METADATA,
  faqAnswerRule, isFaqButtonText, isGreetingText, matchRules, type KeywordRule,
} from "./keyword-replies";

import { isStopRequest, type IncomingMessage } from "./leads";

const HOUR = 3600_000;

export type MessagingEvent = {
  sender?: { id?: string };
  recipient?: { id?: string };
  timestamp?: number;
  message?: {
    mid?: string; text?: string; is_echo?: boolean; app_id?: number | string; metadata?: string;
    quick_reply?: { payload?: string }; attachments?: { type?: string; payload?: { sticker_id?: number } }[];
    referral?: { source?: string };
  };
  postback?: unknown;
};
export type WebhookPayload = { object?: string; entry?: { id?: string; time?: number; messaging?: MessagingEvent[] }[] };

export type ThreadState = { lastAdminAt: number | null; lastCustomerAt: number | null };

/** Storage the handler needs. The D1 version is in lib/messenger/d1-store.ts. */
export interface ReplyStore {
  enabled(): Promise<boolean>;
  /** Records a message id; false if it was seen before (Meta retries webhooks). */
  firstTime(mid: string): Promise<boolean>;
  thread(pageId: string, psid: string): Promise<ThreadState>;
  noteCustomer(pageId: string, psid: string, at: number): Promise<void>;
  noteAdmin(pageId: string, psid: string, at: number): Promise<void>;
  /** When this keyword was last answered in this chat (by us or by Meta's FAQ). */
  lastSent(pageId: string, psid: string, rule: KeywordRule["id"]): Promise<number | null>;
  /** How many keyword replies went to this chat since `since`. */
  sentSince(pageId: string, psid: string, since: number): Promise<number>;
  /** Claims the keyword for this chat; false if another request claimed it first. */
  claim(pageId: string, psid: string, rule: KeywordRule["id"], at: number, source: "bot" | "faq"): Promise<boolean>;
  release(pageId: string, psid: string, rule: KeywordRule["id"], at: number): Promise<void>;
  log(row: { pageId: string; psid: string; rule: string; result: string; ok: boolean }): Promise<void>;
}

export type SendFn = (pageId: string, psid: string, text: string) => Promise<{ ok: true } | { ok: false; error: string }>;

export type Deps = {
  store: ReplyStore;
  send: SendFn;
  appId?: string;
  /** Saves the message to Leads. A failure here never stops the automatic answer. */
  saveLead?: (message: IncomingMessage) => Promise<unknown>;
  /** The customer wrote STOP. */
  stop?: (pageId: string, psid: string, at: number) => Promise<void>;
  now?: () => number;
  /** Waits before answering (REPLY_DELAY_MS in production, 0 in tests). */
  wait?: () => Promise<void>;
};

export type Outcome = { psid: string; action: string; rules?: string[] };

/** Checks Meta's X-Hub-Signature-256 header (HMAC-SHA256 of the raw body with the app secret). */
export async function validSignature(rawBody: string, header: string | null, appSecret: string): Promise<boolean> {
  if (!header?.startsWith("sha256=") || !appSecret) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(appSecret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(rawBody)));
  const expected = [...mac].map((b) => b.toString(16).padStart(2, "0")).join("");
  const given = header.slice(7).toLowerCase();
  if (given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ given.charCodeAt(i);
  return diff === 0;
}

/** Handles one webhook delivery. Only Facebook Page (Messenger) events; Instagram is ignored. */
export async function handleWebhook(payload: WebhookPayload, deps: Deps): Promise<Outcome[]> {
  if (payload.object !== "page") return [];
  const out: Outcome[] = [];
  for (const entry of payload.entry ?? []) {
    for (const ev of entry.messaging ?? []) {
      try {
        out.push(await handleEvent(entry.id ?? "", ev, deps));
      } catch (e) {
        out.push({ psid: "", action: `error: ${e instanceof Error ? e.message : "unknown"}` });
      }
    }
  }
  return out;
}

/** Whether a Page message at `pageAt` came too fast after the customer's message to be typed by a person. */
const isAutomationTime = (pageAt: number, customerAt: number | null) =>
  customerAt !== null && pageAt >= customerAt && pageAt - customerAt < AUTOMATION_ECHO_MS;

async function handleEvent(pageId: string, ev: MessagingEvent, deps: Deps): Promise<Outcome> {
  const { store } = deps;
  const now = deps.now ?? Date.now;
  const msg = ev.message;
  const at = ev.timestamp ?? now();

  // The Page's own messages (staff, Business Suite automations, or us) come back as echoes.
  if (msg?.is_echo) {
    const psid = ev.recipient?.id ?? "";
    if (!psid || !pageId) return { psid, action: "skip: echo without ids" };
    if (msg.metadata === OWN_METADATA || (deps.appId && String(msg.app_id ?? "") === deps.appId)) return { psid, action: "own echo" };
    const text = msg.text ?? "";
    const faq = text ? faqAnswerRule(text) : null;
    if (faq) {
      // Meta's FAQ already answered this topic: count it, so we do not send it again.
      await store.claim(pageId, psid, faq, at, "faq");
      return { psid, action: "faq echo", rules: [faq] };
    }
    if (text && isGreetingText(text)) return { psid, action: "greeting echo" };
    const { lastCustomerAt } = await store.thread(pageId, psid);
    if (isAutomationTime(at, lastCustomerAt)) return { psid, action: "automation echo" };
    await store.noteAdmin(pageId, psid, at);
    return { psid, action: "admin reply" };
  }

  const psid = ev.sender?.id ?? "";
  if (!psid || !pageId || psid === pageId) return { psid, action: "skip: no sender" };
  if (ev.postback) return { psid, action: "skip: button tap" };
  if (!msg) return { psid, action: "skip: not a message" };
  if (msg.mid && !(await store.firstTime(msg.mid))) return { psid, action: "skip: duplicate delivery" };
  await store.noteCustomer(pageId, psid, at);
  const text = (msg.text ?? "").trim();
  if (isStopRequest(text)) {
    await deps.stop?.(pageId, psid, at);
    return { psid, action: "stopped" };
  }
  // A thumbs-up or sticker is not an inquiry.
  const photo = (msg.attachments ?? []).some((a) => !a.payload?.sticker_id);
  await deps.saveLead?.({ pageId, psid, text, photo, fromAd: msg.referral?.source === "ADS", at })
    .catch((e) => console.error("messenger lead not saved", e instanceof Error ? e.message : e));
  if (!text) return { psid, action: "skip: no text" };
  if (msg.quick_reply || isFaqButtonText(text)) return { psid, action: "skip: FAQ button" };
  if (!(await store.enabled())) return { psid, action: "skip: turned off" };

  const matched = matchRules(text);
  if (!matched.length) return { psid, action: "no keyword" };

  // Give Meta's FAQ "similar question" answer or a quick staff reply a moment to land first.
  if (deps.wait) await deps.wait();

  const t = now();
  const thread = await store.thread(pageId, psid);
  // The automation's echo can be handled before this message was recorded, so check the time here too.
  if (thread.lastAdminAt && thread.lastAdminAt > t - ADMIN_QUIET_HOURS * HOUR && !isAutomationTime(thread.lastAdminAt, at)) return { psid, action: "skip: staff answered recently" };

  const windowStart = t - KEYWORD_WINDOW_HOURS * HOUR;
  let budget = Math.min(MAX_REPLIES_PER_MESSAGE, MAX_REPLIES_PER_CHAT - (await store.sentSince(pageId, psid, windowStart)));
  const sent: string[] = [];
  for (const rule of matched) {
    if (budget <= 0) break;
    const last = await store.lastSent(pageId, psid, rule.id);
    if (last && last > windowStart) continue;
    if (!(await store.claim(pageId, psid, rule.id, t, "bot"))) continue;
    const r = await deps.send(pageId, psid, rule.reply);
    if (!r.ok) {
      await store.release(pageId, psid, rule.id, t);
      await store.log({ pageId, psid, rule: rule.id, result: r.error, ok: false });
      continue;
    }
    await store.log({ pageId, psid, rule: rule.id, result: "sent", ok: true });
    sent.push(rule.id);
    budget--;
  }
  return sent.length ? { psid, action: "replied", rules: sent } : { psid, action: "skip: already answered", rules: matched.map((r) => r.id) };
}

export const ruleById = (id: string) => KEYWORD_RULES.find((r) => r.id === id) ?? null;
