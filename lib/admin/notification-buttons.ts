import type { D1Database } from "@cloudflare/workers-types";
import { isStatusStage, statusSubject, type StatusNoticeInput } from "../notices/status-messages";
import { markEmailedByHand, missingNoticeTable, noticeSettings, notificationContact, setNoticeSetting, WAIT_MINUTES, STATUS_EMAIL_FROM, STATUS_EMAIL_REPLY_TO, type NotificationContact } from "../notices/status-notices";
import type { SendEmail } from "./email-verification";
import { AdminError, type AdminUser } from "./security";
import { shareButtons } from "./send-buttons";
import { esc, hidden } from "./ui";

/** WhatsApp and Email buttons under each status notification on the shipment page (Em, 2026-12-22). */
const ACTION = "email_notification";
const SWITCH = "automatic_emails";
const MAX_MESSAGE = 5000;
const subjects: Record<string, string> = {
  "pickup-instructions": "Pickup instructions for your shipment",
  "payment-request": "Payment reminder for your shipment",
  "payment-received": "Payment received, thank you",
  "out-for-delivery": "Your shipment is out for delivery",
  feedback: "How did we do?",
  "supplier-instructions": "Shipping instructions for your supplier",
  "once-shipped": "Please send us the courier details",
};
/** Other messages (the rider, Ni Hao addresses) are not for the customer: the person is chosen in WhatsApp or the email app. */
const sendable = (key: string) => isStatusStage(key) || key in subjects;
/** Messages that state an amount to pay. */
const billed = (key: string) => key === "malabon-warehouse" || key === "payment-request";
const pesos = (centavos: number) => `₱${(centavos / 100).toLocaleString("en-PH", { minimumFractionDigits: centavos % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
export const manila = (value: string) => new Date(value).toLocaleString("en-US", { timeZone: "Asia/Manila", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** Why a message must not go out yet, or null when it can. */
const blocked = (key: string, contact: NotificationContact) =>
  key === "payment-received" ? (contact.fullyPaid ? null : "WhatsApp and Send email appear when the shipment is fully paid.")
  : !billed(key) ? null
    : key === "payment-request" && contact.fullyPaid ? "Fully paid, so no reminder is needed."
      : contact.hold;

function subjectFor(key: string, contact: NotificationContact, message: string): string {
  if (!isStatusStage(key)) return `${subjects[key]}${contact.tracking ? ` | ${contact.tracking}` : ""}`;
  const big = /^🚚 DELIVERY/mu.test(message);
  return statusSubject(key, { tracking: contact.tracking, balance: contact.balance, fullyPaid: contact.fullyPaid, verifiedCbm: big ? 2 : 0 } as StatusNoticeInput);
}

export const htmlFor = (message: string) => `<div style="font-family:Arial,sans-serif;font-size:16px;color:#0b1f45;line-height:1.5;max-width:520px">${message.split(/\n{2,}/).map((block) =>
  `<p>${esc(block).replace(/https:\/\/[^\s<]+/g, (link) => `<a href="${link}">${link}</a>`).replace(/\n/g, "<br>")}</p>`).join("")}</div>`;

export type NotificationButtons = {
  adjust: (messages: Array<[string, string, string]>) => Array<[string, string, string]>;
  footer: (key: string, boxId: string, body: string) => string;
  settings: string;
};

export async function notificationButtons(db: D1Database, shipmentId: string, options: { path: string; csrf: string }): Promise<NotificationButtons> {
  const contact = await notificationContact(db, shipmentId);
  const sent = new Map((await db.prepare("SELECT notes, MAX(created_at) AS at FROM activity_log WHERE entity_type='shipments' AND entity_id=? AND action=? GROUP BY notes")
    .bind(shipmentId, ACTION).all<{ notes: string; at: string }>()).results.map((row) => [row.notes, row.at]));
  const automatic = await noticeSettings(db).catch((error) => { if (missingNoticeTable(error)) return null; throw error; });
  return {
    // Once something is paid, "Total Due" would ask for money the customer already sent.
    adjust: (messages) => !contact || contact.hold || !(contact.paid > 0) ? messages : messages.map(([key, title, body]) => [
      key, title,
      key === "malabon-warehouse" ? contact.malabon
        : key === "payment-request" ? body.replace(/^💰 Total Due: .*$/mu, `💰 Balance: ${pesos(contact.balance)}`) : body,
    ]),
    footer: (key, boxId, body) => {
      if (key === "customer-account-info") return '<p class="muted">Send this from the customer page: generate a temporary password there, and WhatsApp and Send email appear with the password filled in.</p>';
      if (!contact) return "";
      if (!sendable(key)) return shareButtons(boxId, body, `KargoDoor PH${contact.tracking ? ` | ${contact.tracking}` : ""}`);
      const reason = blocked(key, contact);
      if (reason) return `<p class="muted">⏸ ${esc(reason)}</p>`;
      const whatsapp = contact.number
        ? `<a class="button" style="justify-content:center;text-align:center" data-send-link="${esc(boxId)}" href="https://wa.me/${contact.number}?text=${encodeURIComponent(body)}" target="_blank" rel="noopener">Open WhatsApp</a>`
        : '<span class="muted">Add a Philippine mobile number for WhatsApp.</span>';
      const email = contact.email
        ? `<form method="post" action="${esc(options.path)}" data-send-form="${esc(boxId)}" style="margin:0">${hidden("csrf", options.csrf)}${hidden("action", ACTION)}${hidden("id", shipmentId)}${hidden("stage", key)}${hidden("message", body)}<button type="submit">Send email</button></form>`
        : '<span class="muted">Add an email address to send email.</span>';
      const last = sent.get(key);
      return `<div class="actions" style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-top:10px">${whatsapp}${email}</div>
        <p class="muted" style="margin:8px 0 0">WhatsApp opens with the message typed in.${contact.email ? ` Send email goes straight to ${esc(contact.email)}.` : ""}${last ? ` <strong>Emailed ${esc(manila(last))}.</strong>` : ""}</p>`;
    },
    settings: `${automatic ? `<form method="post" action="${esc(options.path)}" style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin:16px 0 0">${hidden("csrf", options.csrf)}${hidden("action", SWITCH)}${hidden("id", shipmentId)}${hidden("value", automatic.email ? "off" : "on")}
      <span><strong>Automatic emails for all shipments: ${automatic.email ? "ON" : "OFF"}.</strong> <span class="muted">${automatic.email ? `Customers are emailed about ${WAIT_MINUTES} minutes after a status changes.` : "Customers get only what you send here."}</span></span>
      <button type="submit">Turn ${automatic.email ? "off" : "on"}</button></form>` : ""}<script src="/admin-notification-buttons.js" defer></script>`,
  };
}

/** Sends one notification, as edited on the page, to the shipment's customer. */
export async function emailNotification(db: D1Database, form: URLSearchParams, user: AdminUser, send: SendEmail, now = Date.now()) {
  const allowed = new Set(["csrf", "action", "id", "stage", "message"]);
  for (const key of form.keys()) if (!allowed.has(key) || form.getAll(key).length !== 1) throw new AdminError("Unexpected or repeated form field.");
  const id = form.get("id") ?? "", key = form.get("stage") ?? "", message = (form.get("message") ?? "").replace(/\r\n/g, "\n").trim();
  if (!sendable(key)) throw new AdminError("Choose a customer message to send.");
  if (!message || message.length > MAX_MESSAGE) throw new AdminError(`The message must be 1 to ${MAX_MESSAGE} characters.`);
  const contact = await notificationContact(db, id);
  if (!contact) throw new AdminError("Record not found.", 404);
  if (!contact.email) throw new AdminError("This customer has no valid email address.");
  const reason = blocked(key, contact);
  if (reason) throw new AdminError(reason);
  const recent = await db.prepare("SELECT 1 FROM activity_log WHERE action=? AND entity_id=? AND notes=? AND created_at>?")
    .bind(ACTION, id, key, new Date(now - 60_000).toISOString()).first();
  if (recent) throw new AdminError("This message was emailed less than a minute ago.", 409);
  await send({ to: contact.email, from: STATUS_EMAIL_FROM, replyTo: STATUS_EMAIL_REPLY_TO, subject: subjectFor(key, contact, message), text: message, html: htmlFor(message) });
  await db.prepare(`INSERT INTO activity_log (id,admin_user_id,action,entity_type,entity_id,old_value,new_value,notes,created_at) VALUES (?,?,?,'shipments',?,NULL,?,?,?)`)
    .bind(crypto.randomUUID(), user.id, ACTION, id, JSON.stringify({ email: contact.email }), key, new Date(now).toISOString()).run();
  if (key === contact.stage) await markEmailedByHand(db, id, key, now);
}

/** The on/off switch for automatic status emails, for every shipment. */
export async function switchAutomaticEmails(db: D1Database, form: URLSearchParams, user: AdminUser, now = Date.now()) {
  const allowed = new Set(["csrf", "action", "id", "value"]);
  for (const key of form.keys()) if (!allowed.has(key) || form.getAll(key).length !== 1) throw new AdminError("Unexpected or repeated form field.");
  const value = form.get("value");
  if (value !== "on" && value !== "off") throw new AdminError("Choose on or off.");
  await setNoticeSetting(db, "email", value === "on", now);
  await db.prepare("INSERT INTO activity_log (id,admin_user_id,action,entity_type,entity_id,old_value,new_value,notes,created_at) VALUES (?,?,'status_updates','settings','email',NULL,?,'Automatic status updates',?)")
    .bind(crypto.randomUUID(), user.id, JSON.stringify({ sending: value }), new Date(now).toISOString()).run();
}
