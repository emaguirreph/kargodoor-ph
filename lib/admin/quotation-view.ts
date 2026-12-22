// The quotation page, laid out like the shipment page (Em, 2026-12-22): next-step bar,
// quotation and money cards, then the messages in three groups with WhatsApp and Send email.
import type { D1Database } from "@cloudflare/workers-types";
import type { SendEmail } from "./email-verification";
import { intlPhone } from "./lead-followups";
import { messageList } from "./message-list";
import { htmlFor, manila } from "./notification-buttons";
import { AdminError, type AdminUser } from "./security";
import { STATUS_EMAIL_FROM, STATUS_EMAIL_REPLY_TO } from "../notices/status-notices";
import { shareButtons } from "./send-buttons";
import { esc, hidden } from "./ui";

export type QuotationMessage = { key: string; title: string; body: string };

export const QUOTATION_EMAIL = "email_quotation";
const MAX_MESSAGE = 5000;
/** Email subjects. The Ni Hao request is not for the customer, so it has none: Ni Hao is chosen in WhatsApp or the email app. */
const subjects: Record<string, string> = {
  sent: "Your KargoDoor PH shipping quotation",
  "follow-up": "Following up on your shipping quotation",
  approved: "Your quotation is approved: next steps",
  "shipping-instructions": "Shipping instructions for your supplier",
  "warehouse-address": "KargoDoor PH warehouse address",
  "formal-export": "Formal export request",
};

export const validEmail = (value: unknown) => {
  const email = String(value ?? "").trim();
  return /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(email) ? email : "";
};

const shortDate = (value: string) => new Date(`${value}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric" });
export const manilaToday = (now = Date.now()) => new Date(now + 8 * 3600_000).toISOString().slice(0, 10);

/** What to do next on a quotation, and the message that goes with it. */
export function quotationNextStep(input: {
  status: string; archived: boolean; validUntil: string; niHaoCost: boolean; shipments: number; today: string;
}): { text: string; done: boolean; message: string } {
  const step = (text: string, message = "", done = false) => ({ text, message, done });
  const { status } = input;
  if (input.archived) return step("This quotation is archived. Nothing more to do.", "", true);
  if (status === "Cancelled") return step("This quotation is cancelled. Nothing more to do.", "", true);
  if (status === "Approved") return input.shipments
    ? step("Approved, and the shipment is created. Continue on the shipment page.", "", true)
    : step("The customer approved. Create the shipment, then send the shipping instructions.", "approved");
  if (!input.niHaoCost) return step("Ask Ni Hao for the price, then enter the Ni Hao cost.", "nihao-quote-request");
  const expired = /^\d{4}-\d{2}-\d{2}$/.test(input.validUntil) && input.validUntil < input.today;
  const until = expired ? shortDate(input.validUntil) : "";
  if (status === "Sent") return expired
    ? step(`The price was valid until ${until}. Check the price, then follow up with the customer.`, "follow-up")
    : step("Follow up with the customer. When they say yes, change the status to Approved.", "follow-up");
  const what = status === "Revised" ? "Send the revised quotation" : "Send the quotation";
  return expired
    ? step(`${status === "Revised" ? "Not sent again yet" : "Still a draft"}, and the price was valid until ${until}. Check the price, then send the quotation.`, "sent")
    : step(`${what}, then change the status to Sent.`, "sent");
}

/** When each message was last emailed from this page. */
export async function quotationEmailsSent(db: D1Database, id: string): Promise<Map<string, string>> {
  const rows = (await db.prepare("SELECT notes, MAX(created_at) AS at FROM activity_log WHERE entity_type='quotations' AND entity_id=? AND action=? GROUP BY notes")
    .bind(id, QUOTATION_EMAIL).all<{ notes: string; at: string }>()).results;
  return new Map(rows.map((row) => [row.notes, row.at]));
}

export function quotationMessagesSection(o: {
  id: string; messages: QuotationMessage[]; next: string; mobile: unknown; email: unknown;
  /** Set only for people who may send email from the admin. */
  csrf: string | null; path: string; archived: boolean; sent: Map<string, string>; justEmailed: string;
}): string {
  const phone = intlPhone(o.mobile), email = validEmail(o.email);
  const footer = (key: string, boxId: string, body: string) => {
    if (o.archived) return "";
    if (!subjects[key]) return shareButtons(boxId, body, "KargoDoor PH price request");
    const whatsapp = phone
      ? `<a class="button" data-send-link="${esc(boxId)}" href="https://wa.me/${phone}?text=${encodeURIComponent(body)}" target="_blank" rel="noopener">Open WhatsApp</a>` : "";
    const send = email && o.csrf
      ? `<form method="post" action="${esc(o.path)}" data-send-form="${esc(boxId)}">${hidden("csrf", o.csrf)}${hidden("action", QUOTATION_EMAIL)}${hidden("quotation_id", o.id)}${hidden("stage", key)}${hidden("message", body)}<button type="submit">Send email</button></form>` : "";
    const missing = [!phone && "a Philippine mobile number for WhatsApp", !email && "an email address to send email"].filter(Boolean).join(" and ");
    const last = o.sent.get(key);
    const hint = [
      whatsapp && "WhatsApp opens with the message typed in.",
      send && `Send email goes straight to ${esc(email)}.`,
      missing && `Add ${missing}.`,
      last && `<strong>Emailed ${esc(manila(last))}.</strong>`,
    ].filter(Boolean).join(" ");
    return `${whatsapp || send ? `<div class="actions qv-send">${whatsapp}${send}</div>` : ""}<p class="muted qv-hint">${hint}</p>`;
  };
  const group = (heading: string, note: string, keys: string[], label = "next") => {
    const messages = keys.flatMap((key) => o.messages.filter((message) => message.key === key))
      .map(({ key, title, body }): [string, string, string] => [key, title, body]);
    const open = keys.includes(o.next);
    return `<details class="sv-messages"${open ? " open" : ""}><summary>${esc(heading)}</summary><div><p class="muted">${esc(note)}</p>${messageList({
      groupId: `quotation-message-${o.id}`, messages, openKey: open ? o.next : keys[0], openLabel: open ? label : "", ariaLabelSuffix: "customer message", footer,
    })}</div></details>`;
  };
  const emailed = o.sent.has(o.justEmailed) ? o.messages.find((message) => message.key === o.justEmailed)?.title : "";
  return `<section id="quotation-messages">
    <h2>Quotation messages</h2>
    ${emailed ? `<p class="notice" role="status">${esc(emailed)} emailed to the customer. The quotation status did not change.</p>` : ""}
    <p class="muted">Open a group and choose a message. Review and edit before sending. Copying or sending a message does not change the quotation status or create a shipment.</p>
    ${group("1. Ni Hao: price request", "Send this to Ni Hao to get their price.", ["nihao-quote-request"])}
    ${group("2. Client: quotation", "The quotation, the follow-up, and what happens after the customer says yes.", ["sent", "follow-up", "approved"])}
    ${group("3. Supplier: shipping instructions and address", "The customer forwards these to their supplier.", ["shipping-instructions", "warehouse-address", "formal-export"])}
    <script src="/admin-notification-buttons.js" defer></script>
  </section>`;
}

/** Emails one quotation message, as edited on the page. Returns the message key. */
export async function emailQuotationMessage(db: D1Database, form: FormData, email: string, user: AdminUser, send: SendEmail, now = Date.now()): Promise<string> {
  const id = String(form.get("quotation_id") ?? ""), key = String(form.get("stage") ?? "");
  const message = String(form.get("message") ?? "").replace(/\r\n/g, "\n").trim();
  if (!Object.hasOwn(subjects, key)) throw new AdminError("Choose a customer message to send.");
  if (!message || message.length > MAX_MESSAGE) throw new AdminError(`The message must be 1 to ${MAX_MESSAGE} characters.`);
  if (!email) throw new AdminError("This quotation has no valid email address.");
  const quotation = await db.prepare("SELECT quotation_number FROM quotations WHERE id=? AND archived_at IS NULL").bind(id).first<{ quotation_number: string }>();
  if (!quotation) throw new AdminError("Quotation not found.", 404);
  const recent = await db.prepare("SELECT 1 FROM activity_log WHERE action=? AND entity_id=? AND notes=? AND created_at>?")
    .bind(QUOTATION_EMAIL, id, key, new Date(now - 60_000).toISOString()).first();
  if (recent) throw new AdminError("This message was emailed less than a minute ago.", 409);
  await send({ to: email, from: STATUS_EMAIL_FROM, replyTo: STATUS_EMAIL_REPLY_TO, subject: `${subjects[key]} | ${quotation.quotation_number}`, text: message, html: htmlFor(message) });
  await db.prepare("INSERT INTO activity_log (id,admin_user_id,action,entity_type,entity_id,old_value,new_value,notes,created_at) VALUES (?,?,?,'quotations',?,NULL,?,?,?)")
    .bind(crypto.randomUUID(), user.id, QUOTATION_EMAIL, id, JSON.stringify({ email }), key, new Date(now).toISOString()).run();
  return key;
}

export const quotationViewCss = `<style>
html body .shipment-view button.sv-btn{box-shadow:none;cursor:pointer;width:auto;margin:0}
.shipment-view .sv-buttons form,.qv-send form{margin:0;padding:0}
.shipment-view .bulk-lines-card{margin-bottom:14px}
.qv-send{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-top:10px}
.qv-send>a{justify-content:center;text-align:center}
.shipment-view .qv-hint{margin:8px 0 0}
@media(max-width:520px){.shipment-view .sv-buttons form{flex:1 1 100%}html body .shipment-view .sv-buttons button.sv-btn{width:100%}}
</style>`;
