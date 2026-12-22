import type { D1Database } from "@cloudflare/workers-types";
import { LEAD_EMAIL_FROM, LEAD_EMAIL_REPLY_TO } from "../leads/lead-emails";
import type { SendEmail } from "./email-verification";
import { dueStep } from "./lead-followups";
import { htmlFor } from "./notification-buttons";
import { validEmail } from "./quotation-view";
import { AdminError, type AdminUser } from "./security";

type Row = Record<string, unknown>;

/**
 * Emails the follow-up that is due now and marks it Sent. The step is claimed
 * before sending, so a double tap can't email twice; a failed send gives it back.
 */
export async function emailFollowup(db: D1Database, lead: Row, form: FormData, user: AdminUser, send: SendEmail, now: string): Promise<void> {
  const step = Number(form.get("step")), message = String(form.get("message") ?? "").replace(/\r\n/g, "\n").trim(), email = validEmail(lead.email);
  if (!Number.isInteger(step) || step < 1 || step > 4 || dueStep(lead, now) !== step) throw new AdminError("This follow-up was already marked or is not due. Reload the page.", 409);
  if (!message || message.length > 5000) throw new AdminError("The message must be 1 to 5000 characters.");
  if (!email) throw new AdminError("This lead has no valid email address.");
  const claimed = await db.prepare("UPDATE leads SET followup_step=?, followup_last_at=?, contacted_status='Yes', updated_at=? WHERE id=? AND followup_step=? AND updated_at=?")
    .bind(step, now, now, lead.id, lead.followup_step, lead.updated_at).run();
  if (!claimed.meta.changes) throw new AdminError("This follow-up was already marked. Reload the page.", 409);
  try {
    await send({ to: email, from: LEAD_EMAIL_FROM, replyTo: LEAD_EMAIL_REPLY_TO, subject: "Following up on your KargoDoor PH inquiry", text: message, html: htmlFor(message) });
  } catch (error) {
    await db.prepare("UPDATE leads SET followup_step=?, followup_last_at=?, contacted_status=?, updated_at=? WHERE id=? AND updated_at=?")
      .bind(lead.followup_step, lead.followup_last_at ?? null, lead.contacted_status, lead.updated_at, lead.id, now).run();
    throw error;
  }
  await db.prepare("INSERT INTO activity_log (id,admin_user_id,action,entity_type,entity_id,old_value,new_value,notes,created_at) VALUES (?,?,'email_followup','leads',?,NULL,?,?,?)")
    .bind(crypto.randomUUID(), user.id, lead.id, JSON.stringify({ email }), `followup-${step}`, now).run();
}
