import type { D1Database } from "@cloudflare/workers-types";
import { LEAD_EMAIL_FROM, LEAD_EMAIL_REPLY_TO, leadMessagesSent, sendLeadMessageOnce, type LeadMessageKey, type LeadMessageSent } from "@/lib/leads/lead-emails";
import type { SendEmail } from "./email-verification";
import { sizeNotGiven } from "./add-inquiry";
import { manilaDateTime } from "./finance-dates";
import { intlPhone } from "./lead-followups";
import { htmlFor, manila } from "./notification-buttons";
import { AdminError, type AdminUser } from "./security";
import { copyButton, copyScript } from "./shipping-instructions";
import { esc, hidden, pesos } from "./ui";

/** The lead page on one screen, with Copy, Email and WhatsApp on each message (Em, 2026-12-22). */
type Row = Record<string, unknown>;
export type LeadMessage = { key: string; title: string; body: string };

const EMAIL_ACTION = "email_lead";
const MAX_MESSAGE = 5000;
const subjects: Record<LeadMessageKey, string> = {
  initial: "Your KargoDoor PH shipping inquiry",
  "follow-up": "Following up on your shipping estimate",
  "check-in": "Still need help shipping from China?",
};

const validEmail = (value: unknown) => {
  const email = String(value ?? "").trim();
  return /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(email) ? email : "";
};

const CSS = `
.lead-page section{padding:16px 18px;margin:0;animation:none}
.lead-page h2{font-size:1.15rem!important;margin:0 0 8px}
.lead-page .actions{gap:8px;margin-top:10px}
.lead-page button:not(.msg-q),.lead-page .button{display:inline-flex;align-items:center;justify-content:center;min-height:40px;padding:7px 16px;font-size:1rem}
.lead-page .lead-quiet{background:#fff!important;color:var(--k-blue);border:1px solid #c5d3ea;box-shadow:none}
.lead-page .lead-danger{color:#b42318}
.lead-page .lead-wa{background:#1a7f46!important}
.lead-page .lead-sent{display:inline-flex;align-items:center;min-height:40px;padding:7px 14px;border-radius:999px;background:var(--k-green-soft);color:#2c5a16;font-weight:700}
.lead-top{border-top:5px solid #1356c9!important;background:#f1f6ff!important;margin-bottom:14px!important}
.lead-head{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px}
.lead-head h2{font-size:1.45rem!important;margin:0}
.lead-head .actions{margin:0}
.lead-pill{display:inline-block;vertical-align:middle;padding:4px 12px;border-radius:999px;background:#fde8e6;color:#9f1f14;font-size:.95rem;font-weight:700}
.lead-pill.ok{background:var(--k-green-soft);color:#2c5a16}
.lead-contact{display:flex;flex-wrap:wrap;gap:4px 20px;margin-top:8px;font-size:1.08rem;font-weight:600;overflow-wrap:anywhere}
.lead-contact .muted{font-weight:400}
.lead-facts{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin:14px 0 0}
.lead-facts>div{background:#fff;border:1px solid #d5e2f7;border-radius:12px;padding:10px 14px}
.lead-page .lead-facts dd{font-size:1.15rem}
.lead-facts small{display:block;font-size:1rem;font-weight:400}
.lead-details{display:grid;gap:8px;margin:12px 0}
.lead-details>div{display:flex;justify-content:space-between;gap:16px}
.lead-details dd{text-align:right}
.lead-more summary{cursor:pointer;font-weight:700;font-size:1.05rem;color:var(--k-blue)}
.lead-more h3{font-size:1.05rem;margin:16px 0 6px}
.lead-page .lead-send{margin:0 0 10px}
.lead-facts dt,.lead-details dt{font-size:1rem;font-weight:600;color:#3d3d3a}
.lead-facts dd,.lead-details dd{margin:0;font-size:1.04rem;font-weight:700;overflow-wrap:anywhere}
.lead-chat{border-top:5px solid #7b4bd1!important;background:#f6f1ff!important}.lead-page .lead-chat h2{font-size:1.15rem!important}.lead-page .lead-chat p{margin:12px 0 0}.lead-chat small{display:block;margin-top:2px}.lead-bubble{display:inline-block;background:#fff;border:1px solid #d9d0f0;border-radius:14px;padding:8px 12px;white-space:pre-wrap;overflow-wrap:anywhere}
.lead-cols{display:grid;grid-template-columns:minmax(0,560px) minmax(0,1fr);gap:14px;align-items:start}
.lead-cols.lead-single{grid-template-columns:minmax(0,1fr)}
.lead-side,.lead-main{display:grid;gap:14px;min-width:0}
.lead-messages{border-top:5px solid #f08a24!important;background:#fff7ec!important}
.lead-side section{border-top:5px solid #7b4bd1;background:#f6f1ff}
.lead-side form.grid{gap:10px}
.lead-side .wide{margin:0}
.lead-side label{font-size:1rem}
.lead-side select,.lead-side textarea{padding:8px;margin-top:4px}
.lead-side textarea{min-height:64px}
.lead-side p{margin:0}
.lead-page .msg-panes{display:block;margin-top:0}
.lead-page .msg-nav{flex-direction:row;margin-bottom:10px}
.lead-page .msg-q{flex:1 1 0;padding:8px 12px;font-size:1rem}
.lead-page .msg-chev,.lead-page .k-copy-wrap>.k-copy-icon,.lead-page .msg-pane details.is-active>summary{display:none!important}
.lead-page .msg-pane{padding:12px}
.lead-page .msg-pane textarea{min-height:140px!important;font-size:1rem;line-height:1.35;field-sizing:content;margin:0;padding-right:10px}
@media(min-width:1560px){.lead-side{grid-template-columns:repeat(2,minmax(0,1fr));grid-template-rows:auto 1fr;align-items:start}.lead-side>section:first-child{grid-row:1/span 2}}
@media(max-width:1100px){.lead-cols{grid-template-columns:minmax(0,1fr)}}
@media(max-width:900px){.lead-page .msg-nav{display:none}.lead-page .msg-pane{padding:0}.lead-page .msg-pane details.is-active>summary{display:block!important}}
@media(max-width:520px){.lead-facts{grid-template-columns:repeat(2,minmax(0,1fr))}.lead-page .lead-head .actions .button{width:auto;flex:1 1 auto}.lead-page .lead-send>*{width:auto!important;font-size:.94rem!important;flex:1 1 0;min-width:0;padding-left:8px;padding-right:8px;white-space:nowrap}.lead-page .lead-send>.lead-sent{flex:1 1 100%;order:-1;justify-content:center}.lead-page .lead-send>form{padding:0}.lead-page .lead-send form button{width:100%;padding:7px 4px;font-size:.94rem}}
`;

/** Which messages this lead already got by email, by hand or automatically. */
export async function leadMessagesEmailed(db: D1Database, leadId: string): Promise<Map<string, LeadMessageSent>> {
  const rows = (await db.prepare("SELECT notes, MAX(created_at) AS at FROM activity_log WHERE entity_type='leads' AND entity_id=? AND action=? GROUP BY notes")
    .bind(leadId, EMAIL_ACTION).all<{ notes: string; at: string }>()).results;
  return new Map([...rows.map((row): [string, LeadMessageSent] => [row.notes, { at: row.at, automatic: false }]), ...await leadMessagesSent(db, leadId)]);
}

export function leadPageBody(lead: Row, o: {
  path: string; csrf: string; canWrite: boolean; item: string; cameFrom?: string; messages: LeadMessage[]; emailed: Map<string, LeadMessageSent>;
  chat?: { pageId: string; messages: { body: string; sent_at: number }[] } | null;
  automaticEmails: string[]; followups: string; manage: string; source?: string; saved: boolean; justEmailed: string;
}): string {
  const id = String(lead.id), link = `${o.path}?id=${encodeURIComponent(id)}`;
  const phone = intlPhone(lead.phone), email = validEmail(lead.email);
  const date = (value: unknown) => Number.isNaN(Date.parse(String(value))) ? "—" : manila(String(value));
  const noSize = sizeNotGiven(lead);
  const size = noSize ? "Size not given yet" : `${esc(lead.cbm)} CBM · ${esc(lead.weight_kg)} kg`;
  const facts: [string, string][] = [
    ["Item", esc(o.item || "—")],
    ["Cargo", `${size}<small>${esc(lead.service_type)}</small>`],
    ["Estimated Rate", noSize ? "—" : pesos(lead.estimated_rate)],
    ["Came from", esc(o.cameFrom || "Not recorded")],
  ];
  const details: [string, string][] = [
    ["Density", lead.density_kg_cbm === null ? "—" : `${Number(lead.density_kg_cbm).toFixed(2)} kg/CBM`],
    ["Sent through", esc(lead.source)],
    ["Consent", Number(lead.consent) ? "Yes" : "No"],
    ["Updated", esc(date(lead.updated_at))],
    ...o.automaticEmails.length ? [["Automatic emails", o.automaticEmails.map(esc).join("<br>")] as [string, string]] : [],
  ];
  const list = (rows: [string, string][], name: string) => `<dl class="${name}">${rows.map(([term, value]) => `<div><dt>${term}</dt><dd>${value}</dd></div>`).join("")}</dl>`;
  const contact = [
    phone ? `<a href="tel:+${phone}">${esc(lead.phone)}</a>` : `<span>${esc(!lead.phone || lead.phone === "Not given" ? "No phone given" : lead.phone)}</span>`,
    email ? `<a href="mailto:${esc(email)}">${esc(email)}</a>` : `<span>${esc(lead.email || "No email given")}</span>`,
    `<span class="muted">Asked ${esc(date(lead.created_at))}</span>`,
  ].join("");
  const status = String(lead.contacted_status ?? "No");
  const pill = `<span class="lead-pill${status === "Yes" ? " ok" : ""}">${status === "Yes" ? "Contacted" : status === "No" ? "Not contacted yet" : esc(status)}</span>`;
  const sentTitle = o.messages.find((message) => message.key === o.justEmailed)?.title;
  const notice = lead.archived_at ? `Archived ${esc(date(lead.archived_at))}`
    : sentTitle && o.emailed.has(o.justEmailed) ? `${esc(sentTitle)} emailed to ${esc(email)}.`
      : o.saved ? "Changes saved." : "";
  const messageBox = (message: LeadMessage, boxId: string) => {
    const whatsapp = phone
      ? `<a class="button lead-wa" data-send-link="${esc(boxId)}"${o.canWrite && !lead.archived_at ? ` data-lead-whatsapp="${esc(id)}" data-csrf="${esc(o.csrf)}"` : ""} href="https://wa.me/${phone}?text=${encodeURIComponent(message.body)}" target="_blank" rel="noopener">WhatsApp</a>` : "";
    const done = o.emailed.get(message.key);
    const send = done ? `<span class="lead-sent">✓ Emailed ${esc(manila(done.at))}</span>` : email && !lead.archived_at
      ? `<form method="post" action="${esc(o.path)}" data-send-form="${esc(boxId)}" style="margin:0">${hidden("csrf", o.csrf)}${hidden("action", "email-message")}${hidden("id", id)}${hidden("stage", message.key)}${hidden("message", message.body)}<button type="submit">Send email</button></form>` : "";
    const missing = [!email && !done && "email address", !phone && "Philippine mobile number"].filter(Boolean);
    const hint = [
      done ? `${done.automatic ? "The website already sent this lead an automatic email for this step" : "You already emailed this message"}, so it can't be emailed again. Copy${phone ? " and WhatsApp still work" : " still works"}.`
        : send && `Send email goes straight to ${esc(email)}, one time only.`,
      missing.length && `This lead gave no ${missing.join(" or ")}.`,
    ].filter(Boolean).join(" ");
    return `<div class="actions lead-send">${copyButton(boxId, "Copy")}${send}${whatsapp}</div><textarea id="${esc(boxId)}" rows="${message.body.split("\n").length + 2}" aria-label="${esc(message.title)} lead message" style="white-space:pre-wrap">${esc(message.body)}</textarea>${hint ? `<p class="muted" style="margin:8px 0 0">${hint}</p>` : ""}`;
  };
  const messages = o.messages.length ? `<section class="lead-messages"><h2>Lead Messages</h2>${o.messages.map((message, index) => {
    const boxId = `lead-message-${id}-${message.key}`;
    return `<details class="customer-notification"${index ? "" : " open"}><summary>${esc(message.title)}</summary>${messageBox(message, boxId)}</details>`;
  }).join("")}${copyScript()}<script src="/admin-notification-buttons.js" defer></script><script src="/admin-lead-whatsapp.js" defer></script></section>` : "";
  const chat = o.chat ? `<section class="lead-chat"><div class="lead-head"><h2>Messenger chat</h2><a class="button lead-quiet" href="https://business.facebook.com/latest/inbox/messenger?asset_id=${encodeURIComponent(o.chat.pageId)}" target="_blank" rel="noopener">Open Messenger inbox</a></div>${o.chat.messages.map((m) => `<p><span class="lead-bubble">${esc(m.body)}</span><small class="muted">${esc(manilaDateTime(new Date(m.sent_at).toISOString()))}</small></p>`).join("")}<p class="muted">Only what the customer wrote at the start of the chat. Read the rest and reply in Messenger.</p></section>` : "";
  const main = `${chat}${messages}`;
  const more = `<details class="lead-more"><summary>More details</summary>${list(details, "lead-details")}${o.source ? `<h3>Source</h3>${o.source}` : ""}${o.canWrite ? `<p class="actions"><a class="button lead-quiet lead-danger" href="${link}&delete=1">Delete permanently</a></p>` : ""}</details>`;
  return `<style>${CSS}</style><div class="lead-page"><section class="lead-top"><div class="lead-head"><h2>${esc(lead.full_name)} <span class="muted" style="font-size:1rem;font-weight:600">${esc(lead.lead_code)}</span> ${pill}</h2><div class="actions"><a class="button lead-quiet" href="${o.path}">Back</a>${o.canWrite && !lead.archived_at ? `<a class="button lead-quiet" href="${link}&archive=1">Archive</a>` : ""}<a class="button" href="/admin/quotations?new=1&lead_id=${encodeURIComponent(id)}">Create Quotation</a></div></div><div class="lead-contact">${contact}</div>${notice ? `<p class="notice" style="margin:12px 0 0">${notice}</p>` : ""}${list(facts, "lead-facts")}</section>
<div class="lead-cols${main ? "" : " lead-single"}">${main ? `<div class="lead-main">${main}</div>` : ""}<div class="lead-side">${o.manage}${o.followups}<section>${more}</section></div></div></div>`;
}

/** Emails one lead message, as edited on the page, once per lead. Returns the message key. */
export async function emailLeadMessage(db: D1Database, form: FormData, user: AdminUser, send: SendEmail, now = Date.now()): Promise<string> {
  const id = String(form.get("id") ?? ""), key = String(form.get("stage") ?? "") as LeadMessageKey;
  const message = String(form.get("message") ?? "").replace(/\r\n/g, "\n").trim();
  if (!Object.hasOwn(subjects, key)) throw new AdminError("Choose a lead message to send.");
  if (!message || message.length > MAX_MESSAGE) throw new AdminError(`The message must be 1 to ${MAX_MESSAGE} characters.`);
  const lead = await db.prepare("SELECT email FROM leads WHERE id=? AND archived_at IS NULL").bind(id).first<{ email: string | null }>();
  if (!lead) throw new AdminError("Lead not found.", 404);
  const email = validEmail(lead.email);
  if (!email) throw new AdminError("This lead has no valid email address.");
  const sent = !(await leadMessagesEmailed(db, id)).has(key) && await sendLeadMessageOnce(db, id, key, email, () =>
    send({ to: email, from: LEAD_EMAIL_FROM, replyTo: LEAD_EMAIL_REPLY_TO, subject: subjects[key], text: message, html: htmlFor(message) }), now);
  if (!sent) throw new AdminError("This lead already got this email. It was not sent again.", 409);
  await db.prepare("INSERT INTO activity_log (id,admin_user_id,action,entity_type,entity_id,old_value,new_value,notes,created_at) VALUES (?,?,?,'leads',?,NULL,?,?,?)")
    .bind(crypto.randomUUID(), user.id, EMAIL_ACTION, id, JSON.stringify({ email }), key, new Date(now).toISOString()).run();
  return key;
}
