import type { D1Database } from "@cloudflare/workers-types";
import { STATUS_EMAIL_FROM, STATUS_EMAIL_REPLY_TO } from "../notices/status-notices";
import type { SendEmail } from "./email-verification";
import { intlPhone } from "./lead-followups";
import { htmlFor, manila } from "./notification-buttons";
import { validEmail } from "./quotation-view";
import { AdminError, type AdminUser } from "./security";
import { esc, hidden } from "./ui";

/** WhatsApp and Send email buttons for the messages outside the shipment status list (Em, 2026-12-22). */
const MAX_MESSAGE = 5000;
/** A message still waiting for a temporary password must not be sent as it is. */
const unfinished = (message: string) => /\[(Click|Generate) /.test(message);

export const sendButtonsScript = '<script src="/admin-notification-buttons.js" defer></script>';

/** Buttons for a message to a known customer: WhatsApp opens their chat, Send email goes straight out. */
export function sendButtons(o: {
  boxId: string; body: string; phone: unknown; email: unknown; path: string; csrf: string;
  /** Hidden fields that tell the page which message to email. */
  fields: Record<string, string>;
  /** When this message was last emailed. */
  last?: string;
  /** Why this message must not be emailed right now. */
  hold?: string;
  newTab?: boolean;
}): string {
  const phone = intlPhone(o.phone), email = validEmail(o.email);
  const whatsapp = phone
    ? `<a class="button" style="justify-content:center;text-align:center" data-send-link="${esc(o.boxId)}" href="https://wa.me/${phone}?text=${encodeURIComponent(o.body)}" target="_blank" rel="noopener">Open WhatsApp</a>` : "";
  const send = email && !o.hold
    ? `<form method="post" action="${esc(o.path)}" data-send-form="${esc(o.boxId)}"${o.newTab ? ' target="_blank"' : ""} style="margin:0">${hidden("csrf", o.csrf)}${Object.entries(o.fields).map(([name, value]) => hidden(name, value)).join("")}${hidden("message", o.body)}<button type="submit">Send email</button></form>` : "";
  const missing = [!phone && "a Philippine mobile number for WhatsApp", !email && "an email address to send email"].filter(Boolean).join(" and ");
  const hint = [
    whatsapp && "WhatsApp opens with the message typed in.",
    send && `Send email goes straight to ${esc(email)}.`,
    email && o.hold && esc(o.hold),
    missing && `Add ${missing}.`,
    o.last && `<strong>Emailed ${esc(manila(o.last))}.</strong>`,
  ].filter(Boolean).join(" ");
  return `${whatsapp || send ? `<div class="actions" style="margin-top:10px">${whatsapp}${send}</div>` : ""}<p class="muted" style="margin:8px 0 0">${hint}</p>`;
}

/** Buttons for a message to someone we have no contact for (Ni Hao, a rider): the person is chosen in WhatsApp or the email app. */
export function shareButtons(boxId: string, body: string, subject: string): string {
  return `<div class="actions" style="margin-top:10px"><a class="button" style="justify-content:center;text-align:center" data-send-link="${esc(boxId)}" href="https://wa.me/?text=${encodeURIComponent(body)}" target="_blank" rel="noopener">Open WhatsApp</a><a class="button" style="justify-content:center;text-align:center" data-send-link="${esc(boxId)}" href="mailto:?subject=${encodeURIComponent(subject)}&amp;body=${encodeURIComponent(body.replace(/\r?\n/g, "\r\n"))}">Open email</a></div>
    <p class="muted" style="margin:8px 0 0">The message is typed in. Choose who to send it to in WhatsApp or your email app.</p>`;
}

/** When each message of a record was last emailed, by message key. */
export async function messagesEmailed(db: D1Database, action: string, entityId: string): Promise<Map<string, string>> {
  const rows = (await db.prepare("SELECT notes, MAX(created_at) AS at FROM activity_log WHERE action=? AND entity_id=? GROUP BY notes")
    .bind(action, entityId).all<{ notes: string; at: string }>()).results;
  return new Map(rows.map((row) => [row.notes, row.at]));
}

/** Emails one message, as edited on the page, and logs it. The log never holds the message: it can contain a password. */
export async function emailMessage(db: D1Database, o: {
  action: string; entityType: string; entityId: string; key: string; to: unknown; subject: string; message: string | null;
}, user: AdminUser, send: SendEmail, now = Date.now()): Promise<void> {
  const message = (o.message ?? "").replace(/\r\n/g, "\n").trim(), email = validEmail(o.to);
  if (!message || message.length > MAX_MESSAGE) throw new AdminError(`The message must be 1 to ${MAX_MESSAGE} characters.`);
  if (unfinished(message)) throw new AdminError("This message has no temporary password yet. Create the customer account or generate a new password first.");
  if (!email) throw new AdminError("This customer has no valid email address.");
  const recent = await db.prepare("SELECT 1 FROM activity_log WHERE action=? AND entity_id=? AND notes=? AND created_at>?")
    .bind(o.action, o.entityId, o.key, new Date(now - 60_000).toISOString()).first();
  if (recent) throw new AdminError("This message was emailed less than a minute ago.", 409);
  await send({ to: email, from: STATUS_EMAIL_FROM, replyTo: STATUS_EMAIL_REPLY_TO, subject: o.subject, text: message, html: htmlFor(message) });
  await db.prepare("INSERT INTO activity_log (id,admin_user_id,action,entity_type,entity_id,old_value,new_value,notes,created_at) VALUES (?,?,?,?,?,NULL,?,?,?)")
    .bind(crypto.randomUUID(), user.id, o.action, o.entityType, o.entityId, JSON.stringify({ email }), o.key, new Date(now).toISOString()).run();
}
