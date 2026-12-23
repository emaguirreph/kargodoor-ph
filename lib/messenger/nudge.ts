// 20-hour Messenger nudge (Em, 2026-12-05). When a customer's last Messenger message
// is about 18–23.5 hours old, the Page sends Em's nudge text once, still inside
// Meta's 24-hour window. Runs from the Worker's cron (custom-worker.ts).
// No Cloudflare or Next.js imports, so it can be tested with node:sqlite.
import type { D1Database } from "@cloudflare/workers-types";
import { ADMIN_QUIET_HOURS, OWN_METADATA } from "./keyword-replies";

const HOUR = 3600_000;
export const NUDGE_SETTING_KEY = "nudge";
/** Earliest / latest age of the customer's last message when the nudge may go out. */
export const NUDGE_MIN_HOURS = 18;
export const NUDGE_MAX_HOURS = 23.5;
/** Never nudge the same chat twice within this many days. */
export const NUDGE_REPEAT_DAYS = 7;
/** Only send between these Manila hours (7:00 AM to 9:59 PM). */
export const NUDGE_FIRST_HOUR = 7;
export const NUDGE_LAST_HOUR = 21;
const MAX_PER_RUN = 20;

/** Em's text. Messenger gives us no name without extra permissions, so "Hello po!". */
export const NUDGE_TEXT = [
  "Hello po! 😊 Andito pa rin po kami kung may tanong kayo sa shipment niyo from China.",
  "Try nyo po yung calculator namin 🙂 https://kargodoorph.com/rates-calculator",
  "",
  "All in Rates po tayo - HASSLE-FREE",
  "No Upfront Fees - Pay upon Release lang po.",
  "",
  "- KargoDoor PH",
].join("\n");

export type NudgeSend = (pageId: string, psid: string, text: string, metadata: string) => Promise<{ ok: true } | { ok: false; error: string }>;

export function manilaHour(now: number): number {
  return new Date(now + 8 * HOUR).getUTCHours();
}

export async function nudgeEnabled(db: D1Database): Promise<boolean> {
  const r = await db.prepare("SELECT value FROM messenger_settings WHERE key=?").bind(NUDGE_SETTING_KEY).first<{ value: string }>();
  return r?.value === "on";
}

export async function setNudgeEnabled(db: D1Database, on: boolean) {
  await db.prepare(`INSERT INTO messenger_settings (key, value, updated_at) VALUES (?, ?, datetime('now'))
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`).bind(NUDGE_SETTING_KEY, on ? "on" : "off").run();
}

/**
 * Sends due nudges. Skips a chat when: the switch is off, it's night in Manila,
 * the customer wrote STOP, staff wrote in the last 6 hours (a conversation is going on), or the chat
 * was nudged in the last 7 days or already for this customer message.
 */
export async function runNudges(db: D1Database, send: NudgeSend, now = Date.now()): Promise<{ sent: number; failed: number; skipped?: string }> {
  try {
    if (!(await nudgeEnabled(db))) return { sent: 0, failed: 0, skipped: "off" };
  } catch {
    return { sent: 0, failed: 0, skipped: "no tables" };
  }
  const hour = manilaHour(now);
  if (hour < NUDGE_FIRST_HOUR || hour > NUDGE_LAST_HOUR) return { sent: 0, failed: 0, skipped: "night" };
  const { results } = await db.prepare(
    `SELECT t.page_id, t.psid, t.last_customer_at FROM messenger_threads t
     LEFT JOIN messenger_nudges n ON n.page_id = t.page_id AND n.psid = t.psid
     WHERE t.last_customer_at BETWEEN ? AND ?
       AND t.stopped_at IS NULL
       AND (t.last_admin_at IS NULL OR t.last_admin_at < ?)
       AND (n.sent_at IS NULL OR (n.sent_at < ? AND n.for_customer_at < t.last_customer_at))
     ORDER BY t.last_customer_at ASC LIMIT ?`,
  ).bind(now - NUDGE_MAX_HOURS * HOUR, now - NUDGE_MIN_HOURS * HOUR, now - ADMIN_QUIET_HOURS * HOUR, now - NUDGE_REPEAT_DAYS * 24 * HOUR, MAX_PER_RUN)
    .all<{ page_id: string; psid: string; last_customer_at: number }>();
  let sent = 0, failed = 0;
  for (const t of results) {
    // Claim first so two overlapping cron runs never send twice.
    const claim = await db.prepare(
      `INSERT INTO messenger_nudges (page_id, psid, sent_at, for_customer_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(page_id, psid) DO UPDATE SET sent_at = excluded.sent_at, for_customer_at = excluded.for_customer_at
       WHERE messenger_nudges.sent_at < ? AND messenger_nudges.for_customer_at < excluded.for_customer_at`,
    ).bind(t.page_id, t.psid, now, t.last_customer_at, now - NUDGE_REPEAT_DAYS * 24 * HOUR).run();
    if (!(claim.meta?.changes ?? 0)) continue;
    const r = await send(t.page_id, t.psid, NUDGE_TEXT, OWN_METADATA);
    await db.prepare("INSERT INTO messenger_reply_log (page_id, psid, rule, ok, result) VALUES (?, ?, 'nudge', ?, ?)")
      .bind(t.page_id, t.psid, r.ok ? 1 : 0, r.ok ? "sent" : r.error.slice(0, 500)).run();
    if (r.ok) sent++;
    else failed++;
  }
  return { sent, failed };
}
