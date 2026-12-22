import type { D1Database } from "@cloudflare/workers-types";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { statusEmail, statusSms, statusStages, stageLabels, smsStages, isStatusStage, type StatusNoticeInput, type StatusStage } from "../notices/status-messages";
import {
  manualUpdate, missingNoticeTable, noticeSettings, setNoticeSetting, shipmentNotices, smsNumber, smsProvider, smsSender, MAX_STATUS_EMAILS_PER_DAY,
  STATUS_EMAIL_FROM, STATUS_EMAIL_REPLY_TO, WAIT_MINUTES, type NoticeRow, type SendSms, type SmsEnv,
} from "../notices/status-notices";
import { resendSender, type SendEmail } from "./email-verification";
import { AdminError, adminOriginAllowed, authenticate, canMutateAdmin, checkCsrf, csrfToken, isRestrictedStaff, type AdminEnv } from "./security";
import { esc, hidden, page } from "./ui";

/** Switches, samples and history for the automatic status emails and texts (Em, 2026-12-22). */
export const statusUpdatesPath = "/admin/status-updates";
const title = "Status Updates";
type Env = AdminEnv & SmsEnv;

const sample: StatusNoticeInput = {
  customerName: "Maria Santos", tracking: "KDSEA-123456", item: "Kitchen organizers", quantity: 3, service: "Sea Freight", warehouse: "Guangzhou",
  received: "2026-12-22", eta: "2027-01-26", declaredCbm: 0.32, declaredWeight: 41, verifiedCbm: 0.35, verifiedWeight: 42, balance: 425000, fullyPaid: false,
};
const sampleFor = (stage: StatusStage): StatusNoticeInput => stage === "awaiting-supplier-dispatch" ? { ...sample, verifiedCbm: null, verifiedWeight: null } : sample;

const manila = (value: string | null) => value
  ? new Date(value).toLocaleString("en-US", { timeZone: "Asia/Manila", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "";
const channel = (status: string | null, at: string | null) => ({
  sent: `✅ Sent ${manila(at)}`, failed: "❌ Failed, please message them yourself", sending: "⚠️ Not confirmed, please check with the customer",
  none: "No contact saved", off: "Not used",
})[status ?? ""] ?? "Not yet";
const stageName = (stage: string) => isStatusStage(stage) ? stageLabels[stage] : stage;
const stateNote = (row: NoticeRow) => row.state === "waiting"
  ? row.detail ? `⏸ ${row.detail}` : `Waiting ${WAIT_MINUTES} minutes, then sends between 8:00 AM and 8:00 PM`
  : row.state === "expired" ? "Not sent: it was too late to be useful" : row.detail ?? "";
const noticeCells = (row: NoticeRow) =>
  `<td>${esc(stageName(row.stage))}</td><td>${esc(channel(row.email_status, row.email_at))}</td><td>${esc(channel(row.sms_status, row.sms_at))}</td><td>${esc(stateNote(row))}</td>`;

/** The "Automatic updates" card on a shipment page. Empty until something is waiting or was sent. */
export async function shipmentNoticesCard(db: D1Database, shipmentId: string): Promise<string> {
  const rows = (await shipmentNotices(db, shipmentId))?.filter((row) => !["baseline", "superseded"].includes(row.state)) ?? [];
  return rows.length ? `<section><h2>Automatic updates</h2><div style="overflow-x:auto"><table><thead><tr><th>Status</th><th>Email</th><th>Text</th><th>Note</th></tr></thead><tbody>${rows.map((row) => `<tr>${noticeCells(row)}</tr>`).join("")}</tbody></table></div></section>` : "";
}

/** One-tap WhatsApp and Text buttons at China Warehouse and Malabon. They open the app with the message typed in; nothing sends by itself. */
export async function manualUpdateCard(db: D1Database, shipmentId: string): Promise<string> {
  const update = await manualUpdate(db, shipmentId);
  if (!update) return "";
  const heading = `<h2>Message the customer: ${esc(stageLabels[update.stage])}</h2>`;
  if (update.hold) return `<section>${heading}<p class="muted">⏸ ${esc(update.hold)}</p></section>`;
  if (!update.number) return `<section>${heading}<p class="muted">Add the customer's Philippine mobile number to use WhatsApp or Text.</p></section>`;
  // admin-lead-followups.js keeps each link in step with edits made in its box.
  const row = (kind: "wa" | "sms", label: string, button: string, href: string, message: string) => {
    const id = `manual-${kind}-${shipmentId}`;
    return `<div class="followup-card" style="margin-top:12px"><textarea id="${esc(id)}" aria-label="${label}" style="width:100%;min-height:${kind === "wa" ? 220 : 90}px;white-space:pre-wrap">${esc(message)}</textarea>
      <div class="actions" style="margin-top:8px"><a class="button" data-followup-link="${kind}" data-followup-source="${esc(id)}" href="${href}${encodeURIComponent(message)}"${kind === "wa" ? ' target="_blank" rel="noopener"' : ""}>${button}</a></div></div>`;
  };
  return `<section>${heading}<p class="muted">The button opens the app with this message typed in. You press send there.</p>
    ${row("wa", "WhatsApp message", "Open WhatsApp", `https://wa.me/${update.number}?text=`, update.whatsapp)}
    ${row("sms", "Text message", "Text (SMS)", `sms:+${update.number}?body=`, update.sms)}
    <script src="/admin-lead-followups.js" defer></script></section>`;
}

async function view(env: Env, csrf: string, notice: string) {
  const db = env.ADMIN_DB;
  const settings = await noticeSettings(db);
  const recent = (await db.prepare(`SELECT n.*, s.tracking_number, c.full_name FROM status_notices n JOIN shipments s ON s.id=n.shipment_id JOIN customers c ON c.id=s.customer_id
    WHERE n.state IN ('waiting','done','expired') ORDER BY n.noticed_at DESC LIMIT 40`).all<NoticeRow & { tracking_number: string; full_name: string }>()).results;
  const contacts = await db.prepare(`SELECT COUNT(*) AS n, SUM(CASE WHEN COALESCE(TRIM(c.email),'')='' THEN 1 ELSE 0 END) AS no_email FROM customers c
    WHERE EXISTS (SELECT 1 FROM shipments s WHERE s.customer_id=c.id AND s.archived_at IS NULL AND s.status NOT IN ('Delivered','Cancelled'))`).first<{ n: number; no_email: number | null }>();
  const toggle = (key: "email" | "sms", label: string, note: string, ready: boolean) => {
    const on = settings[key];
    return `<section><h2>${label}: ${on ? "ON" : "OFF"}</h2><p class="muted">${note}</p>
      <form method="post" action="${statusUpdatesPath}">${hidden("csrf", csrf)}${hidden("action", `${key}_${on ? "off" : "on"}`)}<button type="submit"${!on && !ready ? " disabled" : ""}>Turn ${on ? "off" : "on"}</button></form></section>`;
  };
  const previews = statusStages.map((stage) => {
    const email = statusEmail(stage, sampleFor(stage)), sms = statusSms(stage, sampleFor(stage), true);
    return `<details class="admin-collapsible"><summary>${esc(stageLabels[stage])}${sms ? " (email and text)" : ""}</summary><section><p><strong>Subject:</strong> ${esc(email.subject)}</p>
      <div style="border:1px solid #d5e4ed;border-radius:12px;padding:6px 18px;background:#fff">${email.html}</div>${sms ? `<p><strong>Text:</strong> ${esc(sms)}</p>` : ""}</section></details>`;
  }).join("");
  return `<style>html body .admin-content button:disabled{opacity:.45;cursor:not-allowed}</style>${notice}
    <p>When you change a shipment's status, the customer gets an update after about ${WAIT_MINUTES} minutes. Change it back within that time and nothing is sent.</p>
    <p class="muted">Customers with an open shipment: ${contacts?.n ?? 0}. Without an email saved: ${contacts?.no_email ?? 0}.</p>
    ${toggle("email", "Emails", `All statuses except Cancelled. Up to ${MAX_STATUS_EMAILS_PER_DAY} a day.${env.RESEND_API_KEY ? "" : " Needs the RESEND_API_KEY secret first."}`, Boolean(env.RESEND_API_KEY))}
    ${toggle("sms", "Texts", `${smsStages.map((stage) => stageLabels[stage]).join(" and ")} only.${smsProvider(env) ? ` Sent through ${smsProvider(env)}.` : " Needs the TEXTBEE_API_KEY or SEMAPHORE_API_KEY secret first."}`, Boolean(smsProvider(env)))}
    <section><h2>Test it on yourself</h2><p class="muted">Samples use a made-up customer, Maria Santos.</p>
      <form method="post" action="${statusUpdatesPath}">${hidden("csrf", csrf)}${hidden("action", "test_email")}<button type="submit"${env.RESEND_API_KEY ? "" : " disabled"}>Email me all the samples</button></form>
      <form method="post" action="${statusUpdatesPath}" style="margin-top:12px">${hidden("csrf", csrf)}${hidden("action", "test_sms")}<label>My mobile number<input name="mobile" inputmode="tel" maxlength="20" placeholder="09XX XXX XXXX" required></label><button type="submit" style="margin-top:12px"${smsProvider(env) ? "" : " disabled"}>Text me the ${smsStages.length} samples</button></form></section>
    <section><h2>Latest updates</h2>${recent.length
      ? `<div style="overflow-x:auto"><table><thead><tr><th>Shipment</th><th>Status</th><th>Email</th><th>Text</th><th>Note</th></tr></thead><tbody>${recent.map((row) => `<tr><td><a href="/admin/shipments?id=${esc(encodeURIComponent(row.shipment_id))}">${esc(row.tracking_number)}</a><br>${esc(row.full_name)}</td>${noticeCells(row)}</tr>`).join("")}</tbody></table></div>`
      : '<p class="muted">Nothing sent yet.</p>'}</section>
    <h2>What customers receive</h2>${previews}`;
}

export async function statusUpdatesRequest(request: Request, override?: { env: Env; sendEmail?: SendEmail; sendSms?: SendSms }): Promise<Response> {
  let userName = "";
  try {
    const env = override?.env ?? ((await getCloudflareContext()).env as unknown as Env);
    const user = await authenticate(request, env);
    userName = user.name;
    if (!adminOriginAllowed(env, new URL(request.url).origin)) throw new AdminError("Admin request origin is invalid.", 403);
    if (isRestrictedStaff(user)) throw new AdminError("This account can access only Quotations and Expenses.", 403);
    if (!canMutateAdmin(user)) throw new AdminError("Viewer access is read-only.", 403);
    const csrf = csrfToken(env, user.id, statusUpdatesPath);
    let message = "";
    if (request.method === "POST") {
      const form = await request.formData();
      checkCsrf(env, user.id, statusUpdatesPath, String(form.get("csrf") ?? ""));
      const action = String(form.get("action") ?? "");
      const change = /^(email|sms)_(on|off)$/.exec(action);
      if (change) {
        const key = change[1] as "email" | "sms", on = change[2] === "on";
        if (on && !(key === "email" ? env.RESEND_API_KEY : smsProvider(env))) throw new AdminError("The key for this is not set up in Cloudflare yet.");
        await setNoticeSetting(env.ADMIN_DB, key, on);
        await env.ADMIN_DB.prepare("INSERT INTO activity_log (id,admin_user_id,action,entity_type,entity_id,old_value,new_value,notes,created_at) VALUES (?,?,?,?,?,NULL,?,?,?)")
          .bind(crypto.randomUUID(), user.id, "status_updates", "settings", key, JSON.stringify({ sending: on ? "on" : "off" }), "Automatic status updates", new Date().toISOString()).run();
        message = `${key === "email" ? "Emails are" : "Texts are"} now ${on ? "on. Customers hear about the next status change, not the current one" : "off"}.`;
      } else if (action === "test_email") {
        const send = override?.sendEmail ?? resendSender(env);
        for (const [index, stage] of statusStages.entries()) {
          if (index && !override) await new Promise((resolve) => setTimeout(resolve, 600)); // Resend limits sends per second
          const email = statusEmail(stage, sampleFor(stage));
          await send({ to: user.email, from: STATUS_EMAIL_FROM, replyTo: STATUS_EMAIL_REPLY_TO, ...email, subject: `[Sample] ${email.subject}` });
        }
        message = `${statusStages.length} sample emails sent to ${user.email}.`;
      } else if (action === "test_sms") {
        const number = smsNumber(form.get("mobile"));
        if (!number) throw new AdminError("Type a Philippine mobile number, like 0917 123 4567.");
        const send = override?.sendSms ?? smsSender(env);
        for (const stage of smsStages) await send(number, statusSms(stage, sampleFor(stage), true)!);
        message = `${smsStages.length} sample texts sent to ${number}.`;
      } else throw new AdminError("Unknown action.");
    }
    return page(title, await view(env, csrf, message ? `<p class="notice" role="status">${esc(message)}</p>` : ""), user.name);
  } catch (error) {
    const known = error instanceof AdminError;
    if (!known && !missingNoticeTable(error)) console.error("KargoDoor status updates failed", error instanceof Error ? error.message : "Unknown error");
    const text = known ? error.message : missingNoticeTable(error) ? "Status updates are not set up yet. Database migration 0058 has to be applied first."
      : `Something went wrong. ${error instanceof Error ? error.message.slice(0, 200) : ""}`;
    return page(title, `<p class="notice" role="alert">${esc(text)}</p><p class="actions"><a class="button" href="${statusUpdatesPath}">Try again</a></p>`, userName, known ? error.status : 500);
  }
}
