// Saves and shows where an inquiry came from (migration 0059, Em 2026-12-23).
// No Next.js imports, so it can be tested with node:sqlite.
import type { D1Database } from "@cloudflare/workers-types";
import { channels, isChannel, NOT_RECORDED, readSource, UNKNOWN_CHANNEL, type Channel, type StoredSource } from "@/lib/inquiry-source";
import { AdminError } from "./security";
import { esc, hidden } from "./ui";

export type InquiryKind = "lead" | "booking" | "signup";
export type InquirySource = {
  record_id: string; channel: string; first_channel: string | null; campaign: string | null; medium: string | null;
  referrer_host: string | null; landing_path: string | null; referral_code: string | null; set_by: "auto" | "customer" | "staff";
};
export const missingSourceTable = (error: unknown) => /no such (table|column)/i.test(String((error as Error)?.message ?? error));

/** What the client picked under "How did you find us?" on the sign-up form. */
const heardFrom: Record<string, Channel> = { Facebook: "Facebook", TikTok: "TikTok", Instagram: "Instagram", Google: "Google Search", "Friend or referral": "Referral", Other: "Other" };

/**
 * Called after an inquiry is saved. It never throws: losing the source must never lose the inquiry.
 * What the website saw wins; the client's own answer is used only when the website saw nothing.
 */
export async function saveInquirySource(db: D1Database, kind: InquiryKind, id: string, request: Pick<Request, "headers">, said: { heardFrom?: string; referralCode?: string } = {}) {
  try {
    const seen = readSource(request.headers.get("cookie"));
    const answer = heardFrom[said.heardFrom ?? ""] ?? (said.referralCode ? "Referral" : undefined);
    const known = seen && seen.latest.c !== UNKNOWN_CHANNEL;
    if (!seen && !answer) return;
    const latest: StoredSource["latest"] = known || !answer ? seen!.latest : { c: answer };
    await insert(db, kind, id, {
      channel: latest.c, first: seen?.first.c ?? null, campaign: latest.campaign, medium: latest.medium, host: latest.host,
      path: seen?.first.path, ref: latest.ref ?? said.referralCode, by: known || !answer ? "auto" : "customer",
    });
  } catch (error) {
    if (!missingSourceTable(error)) console.error("Inquiry source not saved", error instanceof Error ? error.message : error);
  }
}

type Values = { channel: string; first: string | null; campaign?: string; medium?: string; host?: string; path?: string; ref?: string; by: "auto" | "customer" | "staff" };
async function insert(db: D1Database, kind: InquiryKind, id: string, v: Values, now = new Date().toISOString()) {
  await db.prepare(`INSERT INTO inquiry_sources (record_type,record_id,channel,first_channel,campaign,medium,referrer_host,landing_path,referral_code,set_by,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(record_type,record_id) DO UPDATE SET channel=excluded.channel, set_by=excluded.set_by, updated_at=excluded.updated_at`)
    .bind(kind, id, v.channel, v.first, v.campaign ?? null, v.medium ?? null, v.host ?? null, v.path ?? null, v.ref || null, v.by, now, now).run();
}

/** Stops a form before anything is saved when the database update is not in yet. */
export async function requireSourceTable(db: D1Database) {
  await db.prepare("SELECT 1 FROM inquiry_sources LIMIT 1").first().catch((error) => {
    throw missingSourceTable(error) ? new AdminError("Inquiry sources need database update 0059 first.", 409) : error;
  });
}

/** Staff correct or fill in the source by hand. The first channel and the tags the website saw are kept. */
export async function setInquirySource(db: D1Database, kind: InquiryKind, id: string, channel: string) {
  if (!isChannel(channel)) throw new AdminError("Choose where the inquiry came from.");
  try { await insert(db, kind, id, { channel, first: null, by: "staff" }); } catch (error) {
    if (missingSourceTable(error)) throw new AdminError("Inquiry sources need database update 0059 first.", 409);
    throw error;
  }
}

export async function readInquirySources(db: D1Database, kind: InquiryKind, ids: string[]): Promise<Map<string, InquirySource>> {
  const found = new Map<string, InquirySource>();
  try {
    // D1 allows 100 bound values in one query.
    for (let i = 0; i < ids.length; i += 90) {
      const some = ids.slice(i, i + 90);
      const rows = (await db.prepare(`SELECT * FROM inquiry_sources WHERE record_type=? AND record_id IN (${some.map(() => "?").join(",")})`).bind(kind, ...some).all<InquirySource>()).results;
      for (const row of rows) found.set(row.record_id, row);
    }
  } catch (error) { if (!missingSourceTable(error)) throw error; }
  return found;
}

export const sourceLabel = (source: InquirySource | undefined) => source?.channel ?? NOT_RECORDED;

/** One line for a detail page: the channel, then only what is really known about it. */
export function sourceDetail(source: InquirySource | undefined): string {
  if (!source) return `${NOT_RECORDED}`;
  const extra = [
    source.campaign && `campaign: ${source.campaign}`,
    source.referral_code && `code: ${source.referral_code}`,
    source.referrer_host && source.channel === "Other website" && source.referrer_host,
    source.first_channel && source.first_channel !== source.channel && source.set_by === "auto" && `first visit: ${source.first_channel}`,
    source.landing_path && `first page: ${source.landing_path}`,
    source.set_by === "staff" ? "set by our team" : source.set_by === "customer" ? "the client told us" : "",
  ].filter(Boolean);
  return `${source.channel}${extra.length ? ` (${extra.join(", ")})` : ""}`;
}

export const channelOptions = (current = "", blank = "") =>
  `${blank ? `<option value="">${esc(blank)}</option>` : ""}${channels.map((c) => `<option${c === current ? " selected" : ""}>${esc(c)}</option>`).join("")}`;

/** Small form on a lead, booking or sign-up page to fix the source by hand. */
export const sourceForm = (action: string, csrf: string, id: string, source: InquirySource | undefined) =>
  `<form method="post" action="${esc(action)}" class="actions source-form" style="align-items:end">${hidden("csrf", csrf)}${hidden("action", "set-source")}${hidden("id", id)}<label style="margin:0">Where did they find us?<select name="channel" required>${channelOptions(source?.channel, source ? "" : "Not recorded. Choose if you know")}</select></label><button>Save source</button></form>`;

/** Remembers which lead a new quotation came from. Kept apart from the save, so a problem here never blocks a quotation. */
export async function linkQuotationToLead(db: D1Database, quotationId: string, leadId: string) {
  if (!/^[\da-f-]{36}$/i.test(leadId)) return;
  try {
    await db.prepare("UPDATE quotations SET lead_id=? WHERE id=? AND EXISTS (SELECT 1 FROM leads WHERE id=?)").bind(leadId, quotationId, leadId).run();
  } catch (error) { if (!missingSourceTable(error)) console.error("Quotation not linked to its lead", error instanceof Error ? error.message : error); }
}
