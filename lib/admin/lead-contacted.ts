import type { D1Database } from "@cloudflare/workers-types";
import { AdminError, type AdminUser } from "./security";
import { LEAD_SAVE_WITH_FOLLOWUP_SQL, leadSaveWithFollowupBinds } from "./lead-followups";

/**
 * One Contacted per lead (Em, 2026-12-23). Contacted means someone on the team called or
 * messaged the lead; automatic emails don't count. "Contacted" used to be a Sales choice too.
 * Leads still saved that way read as Contacted: Yes with Sales: New, and are stored like
 * that the next time they're saved.
 */
type Row = Record<string, unknown>;

export const CONTACTED_SQL = "CASE WHEN contacted_status='No' AND sales_status='Contacted' THEN 'Yes' ELSE contacted_status END";
export const SALES_SQL = "CASE sales_status WHEN 'Contacted' THEN 'New' ELSE sales_status END";
/** Leads nobody has contacted yet: the red number in the menu and the count on the Leads page. */
export const TO_CONTACT_SQL = "SELECT COUNT(*) AS n FROM leads WHERE archived_at IS NULL AND contacted_status='No' AND sales_status!='Contacted'";

export function oneContacted<T extends Row>(lead: T): T {
  if (lead.sales_status !== "Contacted") return lead;
  return { ...lead, sales_status: "New", contacted_status: lead.contacted_status === "No" ? "Yes" : lead.contacted_status };
}

export type WhatsAppContact = { previous: string; revision: string; contacted: string; method: string; changed: boolean };

/** Tapping WhatsApp on a lead sets Contacted from No to Yes and starts its follow-ups. Other choices stay as they are. */
export async function markContactedByWhatsApp(db: D1Database, id: string, user: AdminUser, now = new Date().toISOString()): Promise<WhatsAppContact> {
  if (!/^[\da-f-]{36}$/i.test(id)) throw new AdminError("Invalid lead.");
  const saved = await db.prepare("SELECT * FROM leads WHERE id=? AND archived_at IS NULL").bind(id).first<Row>();
  if (!saved) throw new AdminError("Lead not found.", 404);
  const lead = oneContacted(saved), previous = String(saved.updated_at);
  if (saved.contacted_status !== "No") return { previous, revision: previous, contacted: String(lead.contacted_status), method: String(lead.contact_method), changed: false };
  const method = lead.contact_method === "Not contacted" ? "WhatsApp" : String(lead.contact_method);
  const result = await db.batch([
    db.prepare("INSERT INTO activity_log (id,admin_user_id,action,entity_type,entity_id,new_value,created_at) SELECT ?,?,'update','leads',?,?,? WHERE EXISTS (SELECT 1 FROM leads WHERE id=? AND updated_at=? AND archived_at IS NULL)")
      .bind(crypto.randomUUID(), user.id, id, JSON.stringify({ contacted_status: "Yes", contact_method: method, by: "WhatsApp button" }), now, id, previous),
    db.prepare(LEAD_SAVE_WITH_FOLLOWUP_SQL).bind(...leadSaveWithFollowupBinds({
      contactedStatus: "Yes", contactMethod: method, salesStatus: String(lead.sales_status), leadStatus: String(lead.lead_status),
      notes: saved.notes === null ? null : String(saved.notes), now, id, revision: previous,
    })),
  ]);
  if (!result.at(-1)?.meta.changes) throw new AdminError("Another admin changed this lead. Reload the page.", 409);
  return { previous, revision: now, contacted: "Yes", method, changed: true };
}
