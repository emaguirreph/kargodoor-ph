import type { D1Database } from "@cloudflare/workers-types";
import { esc } from "./ui";
import { validEmail } from "./quotation-view";
import { isPlaceholderName } from "@/lib/messenger/leads";
import { copyButton } from "./shipping-instructions";

/**
 * Lead follow-ups (Em, 2026-12-05). Once a lead is contacted or quoted, a ready
 * Taglish follow-up shows on the Leads page on day 1, 3, 7 and 14. Em sends it
 * herself (Open WhatsApp / Text / Copy) and taps Sent. Nothing is sent
 * automatically: Meta blocks business Messenger messages 24 h after the
 * customer's last message, and website leads only give a phone number.
 *
 * Stops when Sales is Converted/Closed, Lead Status is Inactive, the lead is
 * archived, Em taps Replied, or the phone matches a customer account.
 */

type Row = Record<string, unknown>;

/** Days after the clock starts, for follow-up 1 to 4. */
export const FOLLOWUP_DAYS = [1, 3, 7, 14] as const;
/** After the last follow-up, wait this many days before suggesting Inactive. */
export const CLOSE_OUT_DAYS = 3;
/** Step 5 is not a message: it asks Em to mark the lead Inactive. */
export const CLOSE_OUT_STEP = 5;

const MANILA_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Calendar day number in Manila time, so "day 1" means the next Manila day. */
function manilaDay(iso: string): number {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? Math.floor((ms + MANILA_OFFSET_MS) / DAY_MS) : NaN;
}

/** Last 10 digits of a PH number (9171234567), for matching leads to customers. */
export function phoneKey(phone: unknown): string {
  const digits = String(phone ?? "").replace(/\D/g, "");
  return digits.length >= 10 ? digits.slice(-10) : "";
}

/** 639171234567 for wa.me / sms links, or "" if it doesn't look like a PH mobile. */
export function intlPhone(phone: unknown): string {
  const digits = String(phone ?? "").replace(/\D/g, "");
  if (/^09\d{9}$/.test(digits)) return `63${digits.slice(1)}`;
  if (/^639\d{9}$/.test(digits)) return digits;
  if (/^9\d{9}$/.test(digits)) return `63${digits}`;
  return "";
}

export function isFollowupActive(lead: Row): boolean {
  return !lead.archived_at
    && lead.lead_status === "Active"
    && ["New", "Contacted", "Quotation Sent"].includes(String(lead.sales_status))
    && Boolean(lead.followup_started_at)
    && !lead.followup_stopped_at;
}

/**
 * Which step is due now: 1–4 = send follow-up N, 5 = suggest Inactive, null = nothing.
 * If several steps are overdue (e.g. a lead quoted 8 days ago), only the latest
 * is shown, so the customer never gets a burst of messages.
 */
export function dueStep(lead: Row, now: string): number | null {
  if (!isFollowupActive(lead)) return null;
  const today = manilaDay(now);
  const started = manilaDay(String(lead.followup_started_at));
  if (!Number.isFinite(today) || !Number.isFinite(started)) return null;
  const sent = Math.max(0, Math.min(4, Number(lead.followup_step ?? 0)));
  let due: number | null = null;
  for (let step = sent + 1; step <= FOLLOWUP_DAYS.length; step++) {
    if (today - started >= FOLLOWUP_DAYS[step - 1]) due = step;
  }
  if (due !== null) return due;
  if (sent === FOLLOWUP_DAYS.length) {
    const last = manilaDay(String(lead.followup_last_at ?? lead.followup_started_at));
    if (Number.isFinite(last) && today - last >= CLOSE_OUT_DAYS) return CLOSE_OUT_STEP;
  }
  return null;
}

/** Date (YYYY-MM-DD, Manila) of the next follow-up, or "" if none is left. */
export function nextFollowupDate(lead: Row): string {
  if (!isFollowupActive(lead)) return "";
  const sent = Math.max(0, Math.min(4, Number(lead.followup_step ?? 0)));
  const startMs = Date.parse(String(lead.followup_started_at));
  if (!Number.isFinite(startMs)) return "";
  if (sent >= FOLLOWUP_DAYS.length) return "";
  const day = Math.floor((startMs + MANILA_OFFSET_MS) / DAY_MS) + FOLLOWUP_DAYS[sent];
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

function firstName(lead: Row): string {
  const name = isPlaceholderName(lead.full_name) ? "" : String(lead.full_name ?? "").trim().split(/\s+/)[0] ?? "";
  return name || "po";
}

/** Em's own Taglish wording (2026-12-05). No prices. {item} and Sea/Air are filled in when known. */
export function followupMessage(lead: Row, step: number, item = ""): string {
  const name = firstName(lead);
  const quoted = lead.sales_status === "Quotation Sent";
  const service = lead.service_type === "Air Freight" ? "Air " : lead.service_type === "Sea Freight" ? "Sea " : "";
  const forItem = ` for your ${item || "item"}`;
  const sign = "\n\n- KargoDoor PH";
  switch (step) {
    case 1:
      return quoted
        ? `Hello ${name}! 😊 Kumusta po? Nakita nyo na po yung quote? May tanong po kayo sa rate o process? Thank you po!${sign}`
        : `Hello! 😊 Follow up lang po sa inquiry niyo${forItem}. Try nyo po yung calculator namin 🙂 https://kargodoorph.com/rates-calculator for quick quote po.${sign}`;
    case 2:
      return `Hello ${name}! Follow up lang po sa ${service}${quoted ? "quotation" : "inquiry"} niyo${forItem}. Para ma-lock na natin, i-send lang po ang supplier details at kailan ready ang order. Pwede rin po namin kausapin ang supplier niyo. 📦${sign}`;
    case 3:
      return `Hi ${name}! Ready na po ba ang order niyo? Pwede niyo na i-send sa China warehouse namin. All in Rates and No upfront fees po tayo, bayad lang po kapag dating ng package sa Malabon Warehouse. Thank you po!${sign}`;
    case 4:
      return `Hi ${name}! Last follow-up na po namin ito para hindi kayo maistorbo 🙏 Next time kayo mag-import from China, reply lang po ng "QUOTE" anytime. Salamat po!${sign}`;
    default:
      return "";
  }
}

/** Em's 20-hour Messenger nudge text (2026-12-05), for the automatic nudge once Messenger replies (PR #129) are live. */
export function messengerNudgeMessage(name: string): string {
  const first = name.trim().split(/\s+/)[0] || "po";
  return `Hello ${first}! 😊 Andito pa rin po kami kung may tanong kayo sa shipment niyo from China.\nTry nyo po yung calculator namin 🙂 https://kargodoorph.com/rates-calculator\n\nAll in Rates po tayo - HASSLE-FREE\nNo Upfront Fees - Pay upon Release lang po.\n\n- KargoDoor PH`;
}

// Follow-up clock on a lead save: starts the first time a lead is contacted, and
// starts over from day 0 (steps reset) when the lead moves to Quotation Sent.
const newQuote = "(?='Quotation Sent' AND sales_status!='Quotation Sent')";
const startNow = "(followup_started_at IS NULL AND (?='Yes' OR ? IN ('Contacted','Quotation Sent')))";
export const LEAD_SAVE_WITH_FOLLOWUP_SQL = `UPDATE leads SET contacted_status=?, contact_method=?, sales_status=?, lead_status=?, notes=?, updated_at=?,
  followup_started_at=CASE WHEN ${newQuote} OR ${startNow} THEN ? ELSE followup_started_at END,
  followup_step=CASE WHEN ${newQuote} THEN 0 ELSE followup_step END,
  followup_last_at=CASE WHEN ${newQuote} THEN NULL ELSE followup_last_at END,
  followup_stopped_at=CASE WHEN ${newQuote} THEN NULL ELSE followup_stopped_at END,
  followup_stop_reason=CASE WHEN ${newQuote} THEN NULL ELSE followup_stop_reason END
  WHERE id=? AND updated_at=? AND archived_at IS NULL`;
export function leadSaveWithFollowupBinds(v: { contactedStatus: string; contactMethod: string; salesStatus: string; leadStatus: string; notes: string | null; now: string; id: string; revision: string }): unknown[] {
  const s = v.salesStatus;
  return [v.contactedStatus, v.contactMethod, s, v.leadStatus, v.notes, v.now, s, v.contactedStatus, s, v.now, s, s, s, s, v.id, v.revision];
}

export type DueFollowup = { lead: Row; step: number };

/**
 * Leads with a follow-up due today. Leads whose phone matches a customer
 * account are skipped: they already booked, so they're not a cold lead.
 * Before migration 0055 the columns don't exist, so this returns [].
 */
export async function readDueFollowups(db: D1Database, now = new Date().toISOString()): Promise<DueFollowup[]> {
  let leads: Row[];
  try {
    leads = (await db.prepare(
      `SELECT * FROM leads
       WHERE archived_at IS NULL AND lead_status='Active'
         AND sales_status IN ('New','Contacted','Quotation Sent')
         AND followup_started_at IS NOT NULL AND followup_stopped_at IS NULL
       ORDER BY followup_started_at ASC LIMIT 200`,
    ).all<Row>()).results;
  } catch (error) {
    if (/no such column|no such table/i.test(String((error as Error)?.message ?? error))) return [];
    throw error;
  }
  if (!leads.length) return [];
  const customerPhones = new Set(
    (await db.prepare("SELECT mobile FROM customers").all<{ mobile: string }>()).results.map(row => phoneKey(row.mobile)).filter(Boolean),
  );
  return leads
    .filter(lead => !customerPhones.has(phoneKey(lead.phone)))
    .map(lead => ({ lead, step: dueStep(lead, now) }))
    .filter((entry): entry is DueFollowup => entry.step !== null);
}

const stepLabel = (step: number) => step === CLOSE_OUT_STEP
  ? "No reply after 4 follow-ups"
  : `Follow-up ${step} of 4 · day ${FOLLOWUP_DAYS[step - 1]}`;

/** The "Follow-ups due today" box at the top of the Leads page. */
export function followupsSection(due: DueFollowup[], opts: { path: string; csrf: string; canWrite: boolean; leadItem: (lead: Row) => string; saved?: string }): string {
  const { path, csrf, canWrite, leadItem } = opts;
  const hidden = (lead: Row, action: string, step = 0) => `<input type="hidden" name="csrf" value="${esc(csrf)}"><input type="hidden" name="id" value="${esc(lead.id)}"><input type="hidden" name="action" value="${action}"><input type="hidden" name="step" value="${step}">`;
  const savedNote = opts.saved ? `<p class="notice" role="status">${esc(opts.saved)}</p>` : "";
  const cards = due.map(({ lead, step }) => {
    const item = leadItem(lead);
    const head = `<div class="followup-head"><a href="${path}?id=${esc(lead.id)}"><strong>${esc(lead.full_name)}</strong></a> <small class="muted">${esc(lead.lead_code)} · ${esc(lead.phone)}${item ? ` · ${esc(item)}` : ""} · ${esc(lead.sales_status === "Contacted" ? "New" : lead.sales_status)}</small><span class="k-pill" data-k="${step === CLOSE_OUT_STEP ? "gray" : step === 4 ? "amber" : "blue"}">${esc(stepLabel(step))}</span></div>`;
    if (step === CLOSE_OUT_STEP) {
      return `<li class="followup-card">${head}<p class="muted">They didn't answer any follow-up. Mark them Inactive to clear this list (you can restart from the lead page if they come back).</p>${canWrite ? `<div class="actions"><form method="post">${hidden(lead, "followup-inactive")}<button>Mark Inactive</button></form></div>` : ""}</li>`;
    }
    const text = followupMessage(lead, step, item);
    const messageId = `followup-${String(lead.id)}`;
    const phone = intlPhone(lead.phone);
    const wa = phone ? `<a class="button followup-wa" data-followup-link="wa"${canWrite ? ` data-lead-whatsapp="${esc(lead.id)}" data-csrf="${esc(csrf)}"` : ""} data-followup-source="${esc(messageId)}" href="https://wa.me/${phone}?text=${encodeURIComponent(text)}" target="_blank" rel="noopener">Open WhatsApp</a>` : "";
    const email = validEmail(lead.email);
    const send = email && canWrite ? `<form method="post" data-send-form="${esc(messageId)}">${hidden(lead, "followup-email", step)}<input type="hidden" name="message" value="${esc(text)}"><button title="Emails ${esc(email)} and marks this follow-up Sent">Send email</button></form>` : "";
    const sms = phone ? `<a class="button followup-sms" data-followup-link="sms" data-followup-source="${esc(messageId)}" href="sms:+${phone}?body=${encodeURIComponent(text)}">Text (SMS)</a>` : "";
    return `<li class="followup-card"><details${due.length === 1 ? " open" : ""}><summary>${head}</summary><textarea id="${esc(messageId)}" aria-label="Follow-up message for ${esc(lead.full_name)}" rows="5">${esc(text)}</textarea><div class="actions">${wa}${send}${sms}${copyButton(messageId, "Copy")}${canWrite ? `<form method="post">${hidden(lead, "followup-sent", step)}<button class="followup-sent">Sent ✓</button></form><form method="post">${hidden(lead, "followup-replied")}<button class="followup-replied">Replied, stop</button></form>` : ""}</div></details></li>`;
  });
  // Five at a time, the rest one tap away, so the leads list stays near the top (Em, 2026-12-22).
  const list = `<ul>${cards.slice(0, 5).join("")}</ul>${cards.length > 5 ? `<details class="followup-rest"><summary>Show ${cards.length - 5} more follow-ups</summary><ul>${cards.slice(5).join("")}</ul></details>` : ""}`;
  return `<section id="followups" class="followups"><style>.followups ul{list-style:none;margin:0;padding:0;display:grid;gap:8px}.followup-card{background:#fff;border:1px solid #e1e8f3;border-radius:12px;padding:8px 12px}.followup-card summary{cursor:pointer;list-style:none}.followup-card summary::-webkit-details-marker{display:none}.followup-card summary .followup-head::after{content:"Message ▾";font-size:1rem;font-weight:700;color:#0753ad}.followup-card details[open] summary .followup-head::after{content:"Hide ▴"}.followup-card details[open] summary{margin-bottom:8px}.followup-head{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px;margin:0}.followup-head .k-pill{margin-left:auto}.followup-card textarea{width:100%;min-height:110px;white-space:pre-wrap}.followup-card .actions{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:8px}.followup-card .actions form{margin:0}.followup-rest{margin-top:8px}.followup-rest>summary{cursor:pointer;font-weight:700;color:#0753ad}.followup-rest>ul{margin-top:8px}.followups ul,.followup-card,.followup-card details{min-width:0}.followups ul{grid-template-columns:minmax(0,1fr)!important}@media(min-width:761px){.followup-head{flex-wrap:nowrap!important}.followup-head a,.followup-head .k-pill{white-space:nowrap}.followup-head small{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.followup-card summary .followup-head::after{white-space:nowrap}}.followup-wa{background:linear-gradient(135deg,#1f9d55,#25d366)!important}.followup-replied{background:#fff!important;color:#003b9d!important;border:1px solid #e1e8f3!important;box-shadow:none!important}</style><h2>Follow-ups due today <span class="notice">${due.length}</span></h2>${savedNote}<p class="muted">Nothing sends by itself. Edit the message if you like, open WhatsApp or SMS (or Copy for Messenger/Viber), press send there, then tap <b>Sent ✓</b>. <b>Send email</b> goes straight to the lead and marks the follow-up Sent for you. Tap <b>Replied, stop</b> when the customer answers. Follow-ups go out on day 1, 3, 7 and 14 after you mark a lead Contacted or Quotation Sent.</p>${due.length ? list : '<p class="muted">No follow-ups due today. 🎉</p>'}<script src="/admin-lead-followups.js" defer></script><script src="/admin-lead-whatsapp.js" defer></script><script src="/admin-notification-buttons.js" defer></script></section>`;
}

/** Follow-up status + Restart/Stop on a single lead's page. */
export function followupStatusSection(lead: Row, opts: { path: string; csrf: string; canWrite: boolean; now?: string }): string {
  if (!("followup_step" in lead)) return "";
  const { path, csrf, canWrite } = opts;
  const now = opts.now ?? new Date().toISOString();
  const sent = Number(lead.followup_step ?? 0);
  const hidden = (action: string) => `<input type="hidden" name="csrf" value="${esc(csrf)}"><input type="hidden" name="id" value="${esc(lead.id)}"><input type="hidden" name="action" value="${action}"><input type="hidden" name="return_to" value="lead">`;
  let status: string;
  if (lead.followup_stopped_at) status = `Stopped${lead.followup_stop_reason ? ` (${esc(lead.followup_stop_reason)})` : ""} on ${esc(String(lead.followup_stopped_at).slice(0, 10))}.`;
  else if (!lead.followup_started_at) status = "Not started. Starts when you tap WhatsApp, set Contacted to Yes, or set Sales to Quotation Sent.";
  else if (!isFollowupActive(lead)) status = "Off: the lead is Converted, Closed, Inactive or archived.";
  else {
    const due = dueStep(lead, now);
    const next = nextFollowupDate(lead);
    status = `${sent} of 4 sent.${due !== null ? ` <b><a href="${path}#followups">${due === CLOSE_OUT_STEP ? "Ready to mark Inactive" : `Follow-up ${due} is due now`}</a></b>.` : next ? ` Next follow-up: ${esc(next)}.` : ""}`;
  }
  const buttons = canWrite && !lead.archived_at
    ? `<div class="actions">${isFollowupActive(lead) ? `<form method="post">${hidden("followup-replied")}<button>Stop follow-ups</button></form>` : ""}<form method="post">${hidden("followup-restart")}<button>${lead.followup_started_at ? "Restart follow-ups from today" : "Start follow-ups from today"}</button></form></div>`
    : "";
  return `<section><h2>Follow-ups</h2><p>${status}</p>${buttons}</section>`;
}
