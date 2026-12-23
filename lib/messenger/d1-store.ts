import type { D1Database } from "@cloudflare/workers-types";
// D1 storage for Messenger keyword auto-replies (tables from migration 0054).
import { KEYWORD_WINDOW_HOURS, type KeywordRule } from "./keyword-replies";
import type { ReplyStore } from "./auto-reply";

const WINDOW_MS = KEYWORD_WINDOW_HOURS * 3600_000;
export const SETTING_KEY = "keyword_replies";

export function d1ReplyStore(db: D1Database): ReplyStore {
  return {
    async enabled() {
      const r = await db.prepare("SELECT value FROM messenger_settings WHERE key=?").bind(SETTING_KEY).first<{ value: string }>();
      return r?.value === "on";
    },
    async firstTime(mid) {
      if (Math.random() < 0.02) await db.prepare("DELETE FROM messenger_seen_messages WHERE seen_at < ?").bind(Date.now() - 3 * 86400_000).run();
      const r = await db.prepare("INSERT OR IGNORE INTO messenger_seen_messages (mid, seen_at) VALUES (?, ?)").bind(mid.slice(0, 200), Date.now()).run();
      return (r.meta?.changes ?? 0) > 0;
    },
    async thread(pageId, psid) {
      const r = await db.prepare("SELECT last_admin_at, last_customer_at FROM messenger_threads WHERE page_id=? AND psid=?").bind(pageId, psid).first<{ last_admin_at: number | null; last_customer_at: number | null }>();
      return { lastAdminAt: r?.last_admin_at ?? null, lastCustomerAt: r?.last_customer_at ?? null };
    },
    async noteCustomer(pageId, psid, at) {
      await db.prepare(`INSERT INTO messenger_threads (page_id, psid, last_customer_at) VALUES (?, ?, ?)
        ON CONFLICT(page_id, psid) DO UPDATE SET last_customer_at = MAX(COALESCE(last_customer_at, 0), excluded.last_customer_at)`).bind(pageId, psid, at).run();
    },
    async noteAdmin(pageId, psid, at) {
      await db.prepare(`INSERT INTO messenger_threads (page_id, psid, last_admin_at) VALUES (?, ?, ?)
        ON CONFLICT(page_id, psid) DO UPDATE SET last_admin_at = MAX(COALESCE(last_admin_at, 0), excluded.last_admin_at)`).bind(pageId, psid, at).run();
    },
    async lastSent(pageId, psid, rule) {
      const r = await db.prepare("SELECT sent_at FROM messenger_keyword_sends WHERE page_id=? AND psid=? AND rule=?").bind(pageId, psid, rule).first<{ sent_at: number }>();
      return r?.sent_at ?? null;
    },
    async sentSince(pageId, psid, since) {
      const r = await db.prepare("SELECT COUNT(*) AS n FROM messenger_keyword_sends WHERE page_id=? AND psid=? AND source='bot' AND sent_at > ?").bind(pageId, psid, since).first<{ n: number }>();
      return r?.n ?? 0;
    },
    async claim(pageId, psid, rule: KeywordRule["id"], at, source) {
      // Meta's FAQ answer always counts; our own send only if nothing was sent in the window.
      const sql = source === "faq"
        ? `INSERT INTO messenger_keyword_sends (page_id, psid, rule, sent_at, source) VALUES (?, ?, ?, ?, 'faq')
           ON CONFLICT(page_id, psid, rule) DO UPDATE SET sent_at = MAX(sent_at, excluded.sent_at), source = CASE WHEN excluded.sent_at > sent_at THEN 'faq' ELSE source END`
        : `INSERT INTO messenger_keyword_sends (page_id, psid, rule, sent_at, source) VALUES (?, ?, ?, ?, 'bot')
           ON CONFLICT(page_id, psid, rule) DO UPDATE SET sent_at = excluded.sent_at, source = 'bot' WHERE messenger_keyword_sends.sent_at <= ?`;
      const stmt = source === "faq" ? db.prepare(sql).bind(pageId, psid, rule, at) : db.prepare(sql).bind(pageId, psid, rule, at, at - WINDOW_MS);
      const r = await stmt.run();
      return (r.meta?.changes ?? 0) > 0;
    },
    async release(pageId, psid, rule, at) {
      await db.prepare("DELETE FROM messenger_keyword_sends WHERE page_id=? AND psid=? AND rule=? AND sent_at=? AND source='bot'").bind(pageId, psid, rule, at).run();
    },
    async log(row) {
      await db.prepare("INSERT INTO messenger_reply_log (page_id, psid, rule, ok, result) VALUES (?, ?, ?, ?, ?)")
        .bind(row.pageId, row.psid, row.rule, row.ok ? 1 : 0, row.result.slice(0, 500)).run();
    },
  };
}

export type ReplyLogRow = { id: number; psid: string; rule: string; ok: number; result: string; created_at: string };
export async function recentReplies(db: D1Database, limit = 20): Promise<ReplyLogRow[]> {
  const { results } = await db.prepare("SELECT id, psid, rule, ok, result, created_at FROM messenger_reply_log ORDER BY id DESC LIMIT ?").bind(limit).all<ReplyLogRow>();
  return results;
}
export async function setEnabled(db: D1Database, on: boolean) {
  await db.prepare(`INSERT INTO messenger_settings (key, value, updated_at) VALUES (?, ?, datetime('now'))
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`).bind(SETTING_KEY, on ? "on" : "off").run();
}
export async function isEnabled(db: D1Database) {
  return d1ReplyStore(db).enabled();
}
