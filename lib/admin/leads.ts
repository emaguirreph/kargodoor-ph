import { GUIDE_SOURCE } from "@/lib/landed-cost-guide";
import type { D1Database } from "@cloudflare/workers-types";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { randomUUID } from "node:crypto";
import { authenticate, AdminError, canMutateAdmin, checkCsrf, csrfToken, isRestrictedStaff, type AdminEnv } from "./security";
import { esc, hidden, page, pesos } from "./ui";
import { finishMessage } from "./customer-messages";
import { compactListCss } from "./compact-list";
import { manilaDateTime } from "./finance-dates";
import { automaticEmailsSent, leadEmailStatus } from "@/lib/leads/lead-emails";
import { resendSender } from "./email-verification";
import { CONTACTED_SQL, SALES_SQL, TO_CONTACT_SQL, markContactedByWhatsApp, oneContacted } from "./lead-contacted";
import { emailLeadMessage, leadPageBody, leadMessagesEmailed } from "./lead-page";
import { emailFollowup } from "./lead-followup-email";
import { ADDED_BY_TEAM, addInquiry, addInquiryForm, sizeNotGiven } from "./add-inquiry";
import { channelOptions, readInquirySources, setInquirySource, sourceDetail, sourceForm, sourceLabel } from "./inquiry-source";
import { isChannel, NOT_RECORDED } from "@/lib/inquiry-source";
import { firstChatMessages, isPlaceholderName, MESSENGER_SOURCE, readLeadChat } from "@/lib/messenger/leads";
import { CLOSE_OUT_STEP, LEAD_SAVE_WITH_FOLLOWUP_SQL, leadSaveWithFollowupBinds, dueStep, followupStatusSection, followupsSection, readDueFollowups } from "./lead-followups";

type Row = Record<string, unknown>;
const contacted = ["No", "Yes", "Follow-up Needed"] as const;
const methods = ["Not contacted", "Phone", "Viber", "WhatsApp", "Email"] as const;
const sales = ["New", "Quotation Sent", "Converted", "Closed"] as const;
const lifecycle = ["Active", "Inactive"] as const;
const select = (name: string, current: unknown, values: readonly string[]) => `<select name="${name}">${values.map(value => `<option${String(current) === value ? " selected" : ""}>${esc(value)}</option>`).join("")}</select>`;
const selectLabels: Record<string, string> = { contacted_status: "Contacted", contact_method: "Contact Method", sales_status: "Sales", lead_status: "Lead Status" };
const inlineSelect = (form: string, name: string, current: unknown, values: readonly string[], disabled: boolean) => `<select form="${esc(form)}" name="${name}" aria-label="${selectLabels[name]}"${disabled ? " disabled" : ""}>${values.map(value => `<option${String(current) === value ? " selected" : ""}>${esc(value)}</option>`).join("")}</select>`;

// The website calculators and the chat save what the lead is shipping in notes as
// "Item: …" (no separate column), so read it back from there.
export function leadItem(lead: Row) {
  const match = /(?:^|·)\s*Item:\s*([^·\n]+)/i.exec(String(lead.notes ?? ""));
  return match ? match[1].trim() : "";
}

export function leadMessages(lead: Row) {
  const name = String(lead.full_name || "there");
  // Sourcing and hand-added inquiries can have no size or estimate yet; never show the placeholders.
  const noSize = sizeNotGiven(lead);
  const cbm = noSize ? "" : String(lead.cbm ?? "");
  const weight = noSize ? "" : String(lead.weight_kg ?? "");
  const item = leadItem(lead);
  // Em's short versions (2026-12-19); every message ends with messageFooter "💚💙 KargoDoor PH".
  const first = isPlaceholderName(name) ? "there" : name.trim().split(/\s+/)[0] || "there";
  const fee = noSize || lead.estimated_rate === null || lead.estimated_rate === undefined || lead.estimated_rate === ""
    ? ""
    : `₱${Math.ceil(Number(lead.estimated_rate) / 100).toLocaleString("en-PH")}`;
  const guide = lead.source === GUIDE_SOURCE;
  const about = guide ? `your ${item || "China"} order` : item && fee ? `your ${item} estimate (${fee})` : item ? `your ${item} estimate` : fee ? `your estimate (${fee})` : "your shipping estimate";
  const messages = [
    ["initial", "Initial Reply", finishMessage([
      `Hi ${first}! 😊`,
      "",
      guide ? "Thank you for getting our Landed Cost Guide!" : lead.source === ADDED_BY_TEAM || lead.source === MESSENGER_SOURCE ? "Thank you for your inquiry!" : "Thank you for your inquiry through the KargoDoor PH Shipping Calculator!",
      "",
      ...(item || cbm || fee ? [
        noSize ? "📦 YOUR INQUIRY" : "📦 YOUR SHIPPING ESTIMATE",
        item && `• Item: ${item}`,
        cbm && `• Declared Gross Volume (CBM): ${cbm}`,
        weight && `• Declared Weight (kg): ${weight}`,
        fee && `• Estimated Shipping Fee: ${fee}`,
        "",
      ] : []),
      "📋 To prepare your official quotation, please send:",
      "• Item photo",
      "• Total quantity",
      "• Gross dimensions or total CBM",
      "• Gross weight, including packaging",
      "• Supplier location in China",
    ])],
    ["follow-up", "Follow-Up", finishMessage([
      `Hi ${first}! 😊 Just following up on ${about}.`,
      "",
      "Would you like us to prepare your official quotation? Just reply with your item photo, quantity, and box size and weight.",
    ])],
    ["check-in", "Check-In", finishMessage([
      `Hi ${first}! 😊 Do you still need help shipping your cargo from China?`,
      "",
      "Reply anytime and we'll send your quotation right away.",
    ])],
  ] as const;
  return messages.map(([key, title, body]) => ({ key, title, body }));
}

export async function leadsPage(request: Request, envOverride?: AdminEnv): Promise<Response> {
  try {
    const env = envOverride ?? ((await getCloudflareContext()).env as unknown as AdminEnv);
    const user = await authenticate(request, env);
    const db = env.ADMIN_DB, url = new URL(request.url), path = "/admin/leads";
    // Count for the red number next to Leads in the menu: leads not contacted yet.
    if (request.method === "GET" && url.searchParams.get("count") === "1") {
      const row = isRestrictedStaff(user) ? null : await db.prepare(TO_CONTACT_SQL).first<{ n: number }>();
      const followups = isRestrictedStaff(user) ? 0 : (await readDueFollowups(db)).length;
      return new Response(JSON.stringify({ toContact: Number(row?.n ?? 0), followups }), { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
    }
    if (request.method === "POST") {
      if (!canMutateAdmin(user)) throw new AdminError("Viewer access is read-only.", 403);
      const form = await request.formData();
      checkCsrf(env, user.id, path, String(form.get("csrf") ?? ""));
      const id = String(form.get("id") ?? ""), revision = String(form.get("revision") ?? ""), action = String(form.get("action") ?? "save");
      if (action === "add-inquiry")
        return page("Saved", "", user.name, 303, { Location: `${path}?id=${await addInquiry(db, form, user)}&saved=1` }, true);
      if (action === "set-source") {
        if (!/^[\da-f-]{36}$/i.test(id) || !await db.prepare("SELECT 1 FROM leads WHERE id=?").bind(id).first()) throw new AdminError("Lead not found.", 404);
        await setInquirySource(db, "lead", id, String(form.get("channel") ?? ""));
        return page("Saved", "", user.name, 303, { Location: `${path}?id=${encodeURIComponent(id)}&saved=1` }, true);
      }
      if (action === "delete") {
        if (!/^[\da-f-]{36}$/i.test(id) || !revision || form.get("confirm") !== "DELETE") throw new AdminError('Type DELETE to permanently remove this lead.');
        const lead = await db.prepare("SELECT lead_code FROM leads WHERE id=? AND updated_at=?").bind(id, revision).first<Row>();
        if (!lead) throw new AdminError("Another admin changed this lead. Reload it before deleting.", 409);
        const now = new Date().toISOString();
        const result = await db.batch([
          db.prepare("INSERT INTO activity_log (id,admin_user_id,action,entity_type,entity_id,new_value,created_at) VALUES (?,?,'delete','leads',?,?,?)").bind(randomUUID(), user.id, id, JSON.stringify({ lead_code: lead.lead_code }), now),
          db.prepare("DELETE FROM leads WHERE id=? AND updated_at=?").bind(id, revision),
        ]);
        if (!result.at(-1)?.meta.changes) throw new AdminError("Another admin changed this lead. Reload it before deleting.", 409);
        return page("Lead deleted", "", user.name, 303, { Location: path }, true);
      }
      if (action === "email-message") {
        const key = await emailLeadMessage(db, form, user, resendSender(env));
        return page("Email sent", "", user.name, 303, { Location: `${path}?id=${encodeURIComponent(id)}&emailed=${key}` }, true);
      }
      if (action === "whatsapp-opened")
        return Response.json(await markContactedByWhatsApp(db, id, user), { headers: { "cache-control": "no-store" } });
      if (action.startsWith("followup-")) {
        if (!/^[\da-f-]{36}$/i.test(id)) throw new AdminError("Invalid lead.");
        const lead = await db.prepare("SELECT * FROM leads WHERE id=? AND archived_at IS NULL").bind(id).first<Row>();
        if (!lead) throw new AdminError("Lead not found.", 404);
        if (!("followup_step" in lead)) throw new AdminError("Follow-ups need database update 0055 first.", 409);
        const now = new Date().toISOString();
        if (action === "followup-email") {
          await emailFollowup(db, lead, form, user, resendSender(env), now);
          return page("Saved", "", user.name, 303, { Location: `${path}?followup_saved=${encodeURIComponent(`Follow-up ${String(form.get("step"))} emailed to ${String(lead.full_name)}.`)}#followups` }, true);
        }
        let sql: string, binds: unknown[], note: string;
        if (action === "followup-sent") {
          const step = Number(form.get("step"));
          // Only the step that is due right now can be marked sent (stops double taps).
          if (!Number.isInteger(step) || step < 1 || step > 4 || dueStep(lead, now) !== step) throw new AdminError("This follow-up was already marked or is not due. Reload the page.", 409);
          sql = "UPDATE leads SET followup_step=?, followup_last_at=?, contacted_status='Yes', updated_at=? WHERE id=? AND followup_step<?";
          binds = [step, now, now, id, step];
          note = `Follow-up ${step} marked sent for ${String(lead.full_name)}.`;
        } else if (action === "followup-replied") {
          sql = "UPDATE leads SET followup_stopped_at=?, followup_stop_reason='Replied', updated_at=? WHERE id=?";
          binds = [now, now, id];
          note = `Follow-ups stopped for ${String(lead.full_name)}.`;
        } else if (action === "followup-inactive") {
          if (dueStep(lead, now) !== CLOSE_OUT_STEP) throw new AdminError("This lead still has follow-ups left. Reload the page.", 409);
          sql = "UPDATE leads SET lead_status='Inactive', followup_stopped_at=?, followup_stop_reason='No reply', updated_at=? WHERE id=?";
          binds = [now, now, id];
          note = `${String(lead.full_name)} marked Inactive.`;
        } else if (action === "followup-restart") {
          sql = "UPDATE leads SET followup_started_at=?, followup_step=0, followup_last_at=NULL, followup_stopped_at=NULL, followup_stop_reason=NULL, lead_status='Active', updated_at=? WHERE id=?";
          binds = [now, now, id];
          note = `Follow-ups restarted for ${String(lead.full_name)}.`;
        } else throw new AdminError("Invalid lead update.");
        await db.batch([
          db.prepare("INSERT INTO activity_log (id,admin_user_id,action,entity_type,entity_id,new_value,created_at) VALUES (?,?,'update','leads',?,?,?)").bind(randomUUID(), user.id, id, JSON.stringify({ followup: action, step: form.get("step") ?? null }), now),
          db.prepare(sql).bind(...binds),
        ]);
        const location = form.get("return_to") === "lead"
          ? `${path}?id=${encodeURIComponent(id)}&saved=1`
          : `${path}?followup_saved=${encodeURIComponent(note)}#followups`;
        return page("Saved", "", user.name, 303, { Location: location }, true);
      }
      if (action === "archive") {
        if (!/^[\da-f-]{36}$/i.test(id) || !revision || form.get("confirm") !== "yes") throw new AdminError("Confirm the archive.");
        const now = new Date().toISOString();
        const result = await db.prepare("UPDATE leads SET archived_at=?, updated_at=? WHERE id=? AND updated_at=? AND archived_at IS NULL").bind(now, now, id, revision).run();
        if (!result.meta.changes) throw new AdminError("Another admin changed this lead. Reload it before archiving.", 409);
        return page("Lead archived", "", user.name, 303, { Location: path }, true);
      }
      // A page opened before Sales lost its "Contacted" choice can still send it.
      const status = oneContacted({ contacted_status: String(form.get("contacted_status") ?? ""), sales_status: String(form.get("sales_status") ?? "") });
      const contactedStatus = status.contacted_status, contactMethod = String(form.get("contact_method") ?? ""), salesStatus = status.sales_status, leadStatus = String(form.get("lead_status") ?? "");
      const notes = String(form.get("notes") ?? "").trim();
      if (!/^[\da-f-]{36}$/i.test(id) || !revision || revision.length > 40 || !contacted.includes(contactedStatus as typeof contacted[number]) || !methods.includes(contactMethod as typeof methods[number]) || !sales.includes(salesStatus as typeof sales[number]) || !lifecycle.includes(leadStatus as typeof lifecycle[number]) || notes.length > 4000) throw new AdminError("Invalid lead update.");
      const now = new Date().toISOString();
      const log = () => db.prepare("INSERT INTO activity_log (id,admin_user_id,action,entity_type,entity_id,new_value,created_at) SELECT ?,?,'update','leads',?,?,? WHERE EXISTS (SELECT 1 FROM leads WHERE id=? AND updated_at=? AND archived_at IS NULL)").bind(randomUUID(), user.id, id, JSON.stringify({ contacted_status: contactedStatus, contact_method: contactMethod, sales_status: salesStatus, lead_status: leadStatus, notes }), now, id, revision);
      const result = await db.batch([
        log(),
        db.prepare(LEAD_SAVE_WITH_FOLLOWUP_SQL).bind(...leadSaveWithFollowupBinds({ contactedStatus, contactMethod, salesStatus, leadStatus, notes: notes || null, now, id, revision })),
      ]).catch(async (error: unknown) => {
        // Before migration 0055 the follow-up columns don't exist: save as before.
        if (!/no such column/i.test(String((error as Error)?.message ?? error))) throw error;
        return db.batch([
          log(),
          db.prepare("UPDATE leads SET contacted_status=?, contact_method=?, sales_status=?, lead_status=?, notes=?, updated_at=? WHERE id=? AND updated_at=? AND archived_at IS NULL").bind(contactedStatus, contactMethod, salesStatus, leadStatus, notes || null, now, id, revision),
        ]);
      });
      if (!result.at(-1)?.meta.changes) throw new AdminError("Another admin changed this lead. Reload it before saving.", 409);
      // Saved from the Leads table: stay on the table (same filters) instead of jumping to the lead page.
      const back = String(form.get("return_to") ?? "");
      if (back === "list" || /^\?[\w=&%+.-]{0,400}$/.test(back)) {
        const query = new URLSearchParams(back === "list" ? "" : back.slice(1));
        query.set("saved", id);
        return page("Saved", "", user.name, 303, { Location: `${path}?${query}` }, true);
      }
      return page("Saved", "", user.name, 303, { Location: `${path}?id=${encodeURIComponent(id)}&saved=1` }, true);
    }
    if (url.searchParams.get("new") === "1") {
      if (!canMutateAdmin(user)) throw new AdminError("Viewer access is read-only.", 403);
      return page("Add inquiry", addInquiryForm(path, csrfToken(env, user.id, path)), user.name, 200, {}, true);
    }
    const id = url.searchParams.get("id") ?? "";
    if (id) {
      if (!/^[\da-f-]{36}$/i.test(id)) throw new AdminError("Invalid lead ID.");
      const saved = await db.prepare("SELECT * FROM leads WHERE id=?").bind(id).first<Row>();
      if (!saved) throw new AdminError("Lead not found.", 404);
      const lead = oneContacted(saved);
      if (url.searchParams.get("archive") === "1") {
        if (!canMutateAdmin(user)) throw new AdminError("Viewer access is read-only.", 403);
        return page("Archive lead", `<section><h2>Archive ${esc(lead.lead_code)}</h2><p>This removes the lead from normal lists but retains it for reference.</p><div class="actions"><form method="post"><input type="hidden" name="csrf" value="${esc(csrfToken(env, user.id, path))}"><input type="hidden" name="id" value="${esc(id)}"><input type="hidden" name="revision" value="${esc(lead.updated_at)}"><input type="hidden" name="action" value="archive"><input type="hidden" name="confirm" value="yes"><button>Archive lead</button></form><a class="button" href="${path}?id=${esc(id)}">Cancel</a></div></section>`, user.name, 200, {}, true);
      }
      if (url.searchParams.get("delete") === "1") {
        if (!canMutateAdmin(user)) throw new AdminError("Viewer access is read-only.", 403);
        return page("Delete lead", `<section><h2>Delete ${esc(lead.lead_code)} permanently?</h2><p>This permanently removes this lead. This cannot be undone.</p><form method="post"><input type="hidden" name="csrf" value="${esc(csrfToken(env, user.id, path))}"><input type="hidden" name="id" value="${esc(id)}"><input type="hidden" name="revision" value="${esc(lead.updated_at)}"><input type="hidden" name="action" value="delete"><label>Type DELETE to confirm<input name="confirm" required autocomplete="off"></label><div class="actions"><button>Permanently delete lead</button><a class="button" href="${path}?id=${esc(id)}">Cancel</a></div></form></section>`, user.name, 200, {}, true);
      }
      const canWrite = canMutateAdmin(user), csrf = csrfToken(env, user.id, path);
      const manage = lead.archived_at || !canWrite ? "" : `<section><h2>Status and notes</h2><form method="post" class="grid">${hidden("csrf", csrf)}${hidden("id", lead.id)}${hidden("revision", lead.updated_at)}<label>Contacted${select("contacted_status", lead.contacted_status, contacted)}</label><label>Contact Method${select("contact_method", lead.contact_method, methods)}</label><label>Sales Status${select("sales_status", lead.sales_status, sales)}</label><label>Lead Status${select("lead_status", lead.lead_status, lifecycle)}</label><label class="wide">Notes<textarea name="notes" maxlength="4000">${esc(lead.notes || "")}</textarea></label><p class="wide actions"><button>Save changes</button></p></form></section>`;
      const source = (await readInquirySources(db, "lead", [id])).get(id);
      return page("Lead", leadPageBody(lead, {
        path, csrf, canWrite, cameFrom: sourceDetail(source),
        manage,
        source: manage && sourceForm(path, csrf, id, source),
        item: leadItem(lead),
        messages: canWrite ? leadMessages(lead) : [],
        emailed: canWrite ? await leadMessagesEmailed(db, id) : new Map(),
        chat: await readLeadChat(db, id),
        automaticEmails: await leadEmailStatus(db, id),
        followups: followupStatusSection(lead, { path, csrf, canWrite }),
        saved: url.searchParams.get("saved") === "1",
        justEmailed: url.searchParams.get("emailed") ?? "",
      }), user.name, 200, {}, canWrite);
    }
    const q = (url.searchParams.get("q") ?? "").trim(), service = url.searchParams.get("service") ?? "", contactedStatus = url.searchParams.get("contacted_status") ?? "", salesStatus = (url.searchParams.get("sales_status") ?? "").replace(/^Contacted$/, ""), leadStatus = url.searchParams.get("lead_status") ?? "", from = url.searchParams.get("from") ?? "";
    if ((from && from !== NOT_RECORDED && !isChannel(from)) || q.length > 160 || !["", "Sea Freight", "Air Freight"].includes(service) || !["", ...contacted].includes(contactedStatus) || !["", ...sales].includes(salesStatus) || !["", ...lifecycle].includes(leadStatus)) throw new AdminError("Invalid lead filter.");
    const [rowsResult, count] = await Promise.all([
      db.prepare(`SELECT * FROM leads WHERE archived_at IS NULL AND (?='' OR service_type=?) AND (?='' OR ${CONTACTED_SQL}=?) AND (?='' OR ${SALES_SQL}=?) AND (?='' OR lead_status=?) ${from ? `AND id ${from === NOT_RECORDED ? "NOT IN (SELECT record_id FROM inquiry_sources WHERE record_type='lead' AND ?!='')" : "IN (SELECT record_id FROM inquiry_sources WHERE record_type='lead' AND channel=?)"}` : ""} AND (?='' OR instr(lower(full_name),lower(?))>0 OR instr(phone,?)>0 OR instr(lower(COALESCE(email,'')),lower(?))>0) ORDER BY created_at DESC LIMIT 100`).bind(service, service, contactedStatus, contactedStatus, salesStatus, salesStatus, leadStatus, leadStatus, ...(from ? [from] : []), q, q, q, q).all<Row>(),
      db.prepare(TO_CONTACT_SQL).first<Row>(),
    ]);
    const rows = rowsResult.results.map(oneContacted);
    const sources = await readInquirySources(db, "lead", rows.map((lead) => String(lead.id)));
    const autoEmails = await automaticEmailsSent(db, String(rows.at(-1)?.created_at ?? ""));
    const chats = await firstChatMessages(db, String(rows.at(-1)?.created_at ?? ""));
    const itemText = (lead: Row) => leadItem(lead) || chats.get(String(lead.id)) || "";
    const canWrite = canMutateAdmin(user);
    const due = isRestrictedStaff(user) ? [] : await readDueFollowups(db);
    const followupSaved = (url.searchParams.get("followup_saved") ?? "").slice(0, 200);
    const savedId = url.searchParams.get("saved") ?? "";
    const savedLead = savedId ? rows.find(lead => String(lead.id) === savedId) : undefined;
    const listQuery = new URLSearchParams(url.searchParams);
    listQuery.delete("saved");
    const returnTo = [...listQuery].length ? `?${listQuery}` : "list";
    const leadForms = rows.map(lead => `<form id="lead-${esc(lead.id)}" method="post"><input type="hidden" name="csrf" value="${esc(csrfToken(env, user.id, path))}"><input type="hidden" name="id" value="${esc(lead.id)}"><input type="hidden" name="revision" value="${esc(lead.updated_at)}"><input type="hidden" name="return_to" value="${esc(returnTo)}"></form>`).join("");
    return page("Leads", `${compactListCss}<div class="compact-list">${isRestrictedStaff(user) ? "" : followupsSection(due, { path, csrf: csrfToken(env, user.id, path), canWrite, leadItem, saved: followupSaved })}<style>.leads-table table{min-width:0}.leads-table th,.leads-table td{padding:7px 6px;vertical-align:middle;line-height:1.35}.leads-table td{min-width:0}.leads-table td small{display:block}.leads-table .lead-mail{max-width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.leads-table .lead-tight{white-space:nowrap}.leads-table .lead-auto{color:#2c5a16;font-weight:600;white-space:nowrap}.leads-table select,.leads-table input{margin:0;padding:6px 8px;font-size:1rem}.leads-table select{display:block;min-width:0;width:146px;padding:4px 6px}.leads-table select+select{margin-top:4px}.leads-table .lead-note{display:flex;gap:6px;align-items:center}.leads-table td:nth-child(5){min-width:150px}.leads-table .lead-note input{min-width:96px;width:100%}.leads-table button{padding:7px 12px;white-space:nowrap}.leads-table tr.lead-saved td{background:#e9f9ee}.leads-table tr.lead-dirty td{background:#fff7e0}@media(max-width:760px){.leads-table table{min-width:1200px}.leads-table td:nth-child(5){min-width:210px}}</style><section><div class="actions" style="justify-content:space-between"><h2>Inquiries <span class="notice">Not contacted yet: ${esc(count?.n ?? 0)}</span></h2>${canWrite ? `<a class="button" href="${path}?new=1">+ Add inquiry</a>` : ""}</div><form method="get" class="search"><label>Search name, phone, or email<input name="q" value="${esc(q)}"></label><label>Service<select name="service"><option value="">All</option><option${service === "Sea Freight" ? " selected" : ""}>Sea Freight</option><option${service === "Air Freight" ? " selected" : ""}>Air Freight</option></select></label><label>Contacted<select name="contacted_status"><option value="">All</option>${contacted.map(x => `<option${contactedStatus === x ? " selected" : ""}>${x}</option>`).join("")}</select></label><label>Sales<select name="sales_status"><option value="">All</option>${sales.map(x => `<option${salesStatus === x ? " selected" : ""}>${x}</option>`).join("")}</select></label><label>Lead Status<select name="lead_status"><option value="">All</option>${lifecycle.map(x => `<option${leadStatus === x ? " selected" : ""}>${x}</option>`).join("")}</select></label><label>Came from<select name="from"><option value="">All</option><option${from === NOT_RECORDED ? " selected" : ""}>${NOT_RECORDED}</option>${channelOptions(from)}</select></label><button>Filter</button><a href="${path}">Clear</a></form>${savedLead ? `<p class="notice" role="status">Saved ${esc(savedLead.full_name)} (${esc(savedLead.lead_code)}).</p>` : ""}<p class="muted"><b>Contacted</b> means we called or messaged them. Automatic emails don't count. Changing Contacted, Contact Method, Sales or Lead Status saves right away. For Notes, type then press Enter or Save.</p><script src="/admin-leads-autosave.js" defer></script>${leadForms}<div class="table leads-table"><table><thead><tr><th>Name</th><th>Contacted / Method</th><th>Sales / Lead Status</th><th>Phone / email</th><th>Item / cargo</th><th>Estimated Rate</th><th>Notes</th></tr></thead><tbody>${rows.map(lead => { const form = `lead-${String(lead.id)}`; return `<tr${savedLead === lead ? ' class="lead-saved"' : ""}><td><a href="${path}?id=${esc(lead.id)}">${esc(lead.full_name)}</a><small class="lead-tight">${esc(lead.lead_code)}</small><small class="lead-tight muted">${esc(manilaDateTime(lead.created_at))}</small><small class="lead-tight muted">From: ${esc(sourceLabel(sources.get(String(lead.id))))}</small></td><td>${inlineSelect(form, "contacted_status", lead.contacted_status, contacted, !canWrite)}${inlineSelect(form, "contact_method", lead.contact_method, methods, !canWrite)}</td><td>${inlineSelect(form, "sales_status", lead.sales_status, sales, !canWrite)}${inlineSelect(form, "lead_status", lead.lead_status, lifecycle, !canWrite)}</td><td><span class="lead-tight">${esc(lead.phone)}</span>${lead.email ? `<small class="lead-mail" title="${esc(lead.email)}">${esc(lead.email)}</small>` : ""}${autoEmails.has(String(lead.id)) ? `<small class="lead-auto">✓ Auto email sent ${esc(autoEmails.get(String(lead.id)))}</small>` : ""}</td><td><div class="clamp-2" title="${esc(itemText(lead))}">${leadItem(lead) || !itemText(lead) ? esc(leadItem(lead) || "—") : `“${esc(itemText(lead))}”`}</div><small>${sizeNotGiven(lead) ? "Size not given yet" : `${esc(lead.service_type)} · ${esc(Number(Number(lead.cbm).toFixed(4)))} CBM · ${esc(lead.weight_kg)} kg${lead.density_kg_cbm === null ? "" : ` · ${Number(lead.density_kg_cbm).toFixed(2)} kg/CBM`}`}</small></td><td class="lead-tight">${sizeNotGiven(lead) ? "—" : pesos(lead.estimated_rate)}</td><td><div class="lead-note"><input form="${esc(form)}" name="notes" aria-label="Notes" title="${esc(lead.notes || "")}" value="${esc(lead.notes || "")}" maxlength="4000"${canWrite ? "" : " disabled"}><button form="${esc(form)}"${canWrite ? "" : " disabled"}>Save</button></div></td></tr>`; }).join("") || '<tr><td colspan="7">No leads found.</td></tr>'}</tbody></table></div></section></div>`, user.name, 200, {}, canWrite);
  } catch (error) {
    const err = error instanceof AdminError ? error : new AdminError("Leads are unavailable.", 500);
    return page("Leads", `<p class="notice">${esc(err.message)}</p>`, "", err.status);
  }
}
