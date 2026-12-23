// New Messenger chats become Leads (Em, 2026-12-23). One lead per chat, with the customer's
// first messages, and their mobile or email once they type it. Off until turned on in FB Posts.
// No Cloudflare or Next.js imports, so it can be tested with node:sqlite.
import type { D1Database } from "@cloudflare/workers-types";
import { matchRules, normalize } from "./keyword-replies";

export const LEADS_SETTING_KEY = "messenger_leads";
export const MESSENGER_SOURCE = "Messenger";
/** Only the start of a chat is kept, enough to know what they need. */
export const MAX_MESSAGES_PER_LEAD = 30;
const MAX_MESSAGE_LENGTH = 1000;

/** Shown when Facebook gives no name (it needs Meta's approval, or the profile is private). */
export const placeholderName = (psid: string) => `Messenger customer ${psid.slice(-4)}`;
export const isPlaceholderName = (name: unknown) => /^Messenger customer \S{1,4}$/.test(String(name ?? ""));

const STOP_WORDS = new Set(["stop", "stop po", "stop please", "please stop", "stop na", "stop na po", "stop messages", "stop messaging", "unsubscribe"]);
/** The whole message asks us to stop, as our Terms promise. "Don't stop" or "stop over" does not count. */
export const isStopRequest = (text: string) => STOP_WORDS.has(normalize(text));
export const isDeleteRequest = (text: string) => /^(please )?delete my data( po| please)?$/.test(normalize(text));

const SMALL_TALK = new Set(["ok", "okay", "ok po", "okay po", "sige", "sige po", "thanks", "thank you", "thank you po", "ty", "salamat", "salamat po", "yes", "yes po", "opo", "no", "noted", "noted po"]);
/** A tracking question comes from someone who already ships with us, and "thank you" is not an inquiry. */
export function startsInquiry(text: string): boolean {
  const t = normalize(text);
  if (SMALL_TALK.has(t) || isStopRequest(text) || isDeleteRequest(text)) return false;
  const topics = matchRules(text);
  return !(topics.length && topics.every((rule) => rule.id === "track"));
}

/** The first Philippine mobile number in the text as 09XXXXXXXXX, or "". */
export function findMobile(text: string): string {
  const match = /(?<![\d+])(?:\+?63|0)[\s.-]?(9\d{2})[\s.-]?(\d{3})[\s.-]?(\d{4})(?!\d)/.exec(text);
  return match ? `0${match[1]}${match[2]}${match[3]}` : "";
}
export function findEmail(text: string): string {
  const match = /[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/i.exec(text);
  return match && match[0].length <= 254 ? match[0].toLowerCase() : "";
}

export async function leadsEnabled(db: D1Database): Promise<boolean> {
  const row = await db.prepare("SELECT value FROM messenger_settings WHERE key=?").bind(LEADS_SETTING_KEY).first<{ value: string }>();
  return row?.value === "on";
}
export async function setLeadsEnabled(db: D1Database, on: boolean) {
  // Fails here, before anything is switched on, when the database update is not in yet.
  await db.prepare("SELECT 1 FROM messenger_leads LIMIT 1").first();
  await db.prepare(`INSERT INTO messenger_settings (key, value, updated_at) VALUES (?, ?, datetime('now'))
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`).bind(LEADS_SETTING_KEY, on ? "on" : "off").run();
}

export type IncomingMessage = { pageId: string; psid: string; text: string; photo: boolean; fromAd: boolean; at: number };
/** The customer's name from Facebook, or null when Facebook does not give it. */
export type NameLookup = (pageId: string, psid: string) => Promise<string | null>;

/** Saves the message to the chat's lead, making the lead first if this is a new inquiry. */
export async function saveMessengerLead(db: D1Database, message: IncomingMessage, lookupName: NameLookup, newId: () => string = () => crypto.randomUUID()): Promise<"created" | "added" | "skipped"> {
  const { pageId, psid, at } = message;
  const body = (message.text || (message.photo ? "[Sent a photo or file]" : "")).trim().slice(0, MAX_MESSAGE_LENGTH);
  if (!body || !(await leadsEnabled(db))) return "skipped";
  const findLead = () => db.prepare("SELECT l.id, l.full_name FROM messenger_leads m JOIN leads l ON l.id=m.lead_id WHERE m.page_id=? AND m.psid=?").bind(pageId, psid).first<{ id: string; full_name: string }>();
  let lead = await findLead(), created = false;
  if (!lead && message.text && !startsInquiry(message.text)) return "skipped";

  const askName = async () => (await lookupName(pageId, psid).catch(() => null))?.replace(/\s+/g, " ").trim().slice(0, 160) || null;
  if (!lead) {
    const id = newId(), now = new Date(at).toISOString(), name = await askName() ?? placeholderName(psid);
    // One transaction: if two messages arrive together, the second one finds the chat taken and adds no lead.
    await db.batch([
      db.prepare(`INSERT INTO leads (id,lead_code,full_name,phone,email,service_type,cbm,weight_kg,density_kg_cbm,estimated_rate,source,contacted_status,sales_status,notes,consent,created_at,updated_at)
        SELECT ?, 'KD-LEAD-' || printf('%06d', COALESCE((SELECT MAX(CAST(substr(lead_code,9) AS INTEGER)) FROM leads WHERE lead_code LIKE 'KD-LEAD-%'),0)+1),
          ?, 'Not given', NULL, 'Sea Freight', 0.001, 0.001, NULL, 0, ?, 'No', 'New', 'Size not given yet', 0, ?, ?
        WHERE NOT EXISTS (SELECT 1 FROM messenger_leads WHERE page_id=? AND psid=?)`).bind(id, name, MESSENGER_SOURCE, now, now, pageId, psid),
      db.prepare("INSERT INTO messenger_leads (page_id,psid,lead_id,created_at) SELECT ?,?,?,? WHERE EXISTS (SELECT 1 FROM leads WHERE id=?)").bind(pageId, psid, id, now, id),
      db.prepare(`INSERT INTO inquiry_sources (record_type,record_id,channel,set_by,created_at,updated_at)
        SELECT 'lead',?,?,'auto',?,? WHERE EXISTS (SELECT 1 FROM leads WHERE id=?)`).bind(id, message.fromAd ? "Facebook Ads" : "Messenger", now, now, id),
    ]);
    lead = await findLead();
    if (!lead) return "skipped";
    created = lead.id === id;
  } else if (isPlaceholderName(lead.full_name)) {
    const name = await askName();
    if (name) await db.prepare("UPDATE leads SET full_name=? WHERE id=? AND full_name=?").bind(name, lead.id, lead.full_name).run();
  }

  await db.prepare("INSERT INTO messenger_lead_messages (lead_id,body,sent_at) SELECT ?,?,? WHERE (SELECT COUNT(*) FROM messenger_lead_messages WHERE lead_id=?) < ?")
    .bind(lead.id, body, at, lead.id, MAX_MESSAGES_PER_LEAD).run();
  // updated_at stays as it is, so a lead that is open in admin can still be saved.
  const mobile = findMobile(message.text), email = findEmail(message.text);
  if (mobile) await db.prepare("UPDATE leads SET phone=? WHERE id=? AND phone='Not given'").bind(mobile, lead.id).run();
  if (email) await db.prepare("UPDATE leads SET email=? WHERE id=? AND COALESCE(email,'')=''").bind(email, lead.id).run();
  return created ? "created" : "added";
}

/** STOP: no more automatic follow-up in this chat, and no more follow-up reminders for its lead. */
export async function stopFollowups(db: D1Database, pageId: string, psid: string, at: number) {
  await db.prepare(`INSERT INTO messenger_threads (page_id, psid, stopped_at) VALUES (?, ?, ?)
    ON CONFLICT(page_id, psid) DO UPDATE SET stopped_at = excluded.stopped_at`).bind(pageId, psid, at).run();
  await db.prepare(`UPDATE leads SET followup_stopped_at=?, followup_stop_reason='Asked us to stop'
    WHERE followup_stopped_at IS NULL AND id IN (SELECT lead_id FROM messenger_leads WHERE page_id=? AND psid=?)`).bind(new Date(at).toISOString(), pageId, psid).run();
}

const missingTable = (error: unknown) => /no such table/i.test(String((error as Error)?.message ?? error));

/** A lead's chat, oldest first, for the lead page. */
export async function readLeadChat(db: D1Database, leadId: string): Promise<{ pageId: string; messages: { body: string; sent_at: number }[] } | null> {
  try {
    const chat = await db.prepare("SELECT page_id FROM messenger_leads WHERE lead_id=?").bind(leadId).first<{ page_id: string }>();
    if (!chat) return null;
    return { pageId: chat.page_id, messages: (await db.prepare("SELECT body, sent_at FROM messenger_lead_messages WHERE lead_id=? ORDER BY id").bind(leadId).all<{ body: string; sent_at: number }>()).results };
  } catch (error) {
    if (missingTable(error)) return null;
    throw error;
  }
}

/** The first message of each chat, for the Leads list. */
export async function firstChatMessages(db: D1Database, since: string): Promise<Map<string, string>> {
  try {
    const rows = (await db.prepare("SELECT lead_id, body FROM messenger_lead_messages WHERE id IN (SELECT MIN(m.id) FROM messenger_lead_messages m JOIN leads l ON l.id=m.lead_id WHERE l.created_at>=? GROUP BY m.lead_id)").bind(since).all<{ lead_id: string; body: string }>()).results;
    return new Map(rows.map((row) => [row.lead_id, row.body]));
  } catch (error) {
    if (missingTable(error)) return new Map();
    throw error;
  }
}
