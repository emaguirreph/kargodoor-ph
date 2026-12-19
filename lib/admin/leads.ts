import type { D1Database } from "@cloudflare/workers-types";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { randomUUID } from "node:crypto";
import { authenticate, AdminError, canMutateAdmin, checkCsrf, csrfToken, isRestrictedStaff, type AdminEnv } from "./security";
import { esc, page, pesos } from "./ui";
import { copyButton, copyScript } from "./shipping-instructions";
import { finishMessage } from "./customer-messages";
import { CLOSE_OUT_STEP, LEAD_SAVE_WITH_FOLLOWUP_SQL, leadSaveWithFollowupBinds, dueStep, followupStatusSection, followupsSection, readDueFollowups } from "./lead-followups";

type Row = Record<string, unknown>;
const contacted = ["No", "Yes", "Follow-up Needed"] as const;
const methods = ["Not contacted", "Phone", "Viber", "WhatsApp", "Email"] as const;
const sales = ["New", "Contacted", "Quotation Sent", "Converted", "Closed"] as const;
const lifecycle = ["Active", "Inactive"] as const;
const select = (name: string, current: unknown, values: readonly string[]) => `<select name="${name}">${values.map(value => `<option${String(current) === value ? " selected" : ""}>${esc(value)}</option>`).join("")}</select>`;
const inlineSelect = (form: string, name: string, current: unknown, values: readonly string[], disabled: boolean) => `<select form="${esc(form)}" name="${name}"${disabled ? " disabled" : ""}>${values.map(value => `<option${String(current) === value ? " selected" : ""}>${esc(value)}</option>`).join("")}</select>`;

// The website calculators and the chat save what the lead is shipping in notes as
// "Item: …" (no separate column), so read it back from there.
export function leadItem(lead: Row) {
  const match = /(?:^|·)\s*Item:\s*([^·\n]+)/i.exec(String(lead.notes ?? ""));
  return match ? match[1].trim() : "";
}

function leadMessages(lead: Row) {
  const name = String(lead.full_name || "there");
  const service = String(lead.service_type || "");
  const cbm = String(lead.cbm ?? "");
  const weight = String(lead.weight_kg ?? "");
  const estimate = lead.estimated_rate === null || lead.estimated_rate === undefined || lead.estimated_rate === "" ? "" : pesos(lead.estimated_rate);
  const id = String(lead.id || "lead");
  const item = leadItem(lead);
  const inquiry = [
    "📦 Your Inquiry",
    item && `Item: ${item}`,
    service && `Service: ${service}`,
    cbm && `Declared Gross Volume (CBM): ${cbm}`,
    weight && `Declared Weight (kg): ${weight}`,
    estimate && `Estimated Rate: ${estimate}`,
  ];
  const needed = [
    "• Item description and photo",
    "• Quantity, dimensions or total CBM, and weight",
    "• Supplier location in China",
  ];
  const messages = [
    // Em's own wording (2026-12-19), with her own sign-off instead of messageFooter.
    ["initial", "Initial Reply", [
      `Hi ${name}! 😊`,
      "",
      "Thank you for your inquiry through the KargoDoor PH Shipping Calculator!",
      "",
      ...(item || cbm || estimate ? [
        "📦 Your Shipping Estimate",
        ...(item ? [`• Item: ${item}`] : []),
        ...(cbm ? [`• Declared Gross Volume (CBM): ${cbm}`] : []),
        ...(estimate ? [`• Estimated Shipping Fee: ${estimate}`] : []),
        "",
      ] : []),
      "📋 To prepare your official quotation, please provide:",
      "• Item description and photo",
      "• Total quantity",
      "• Gross dimensions or total CBM",
      "• Gross weight, including packaging",
      "• Supplier location in China",
      "",
      "Important Reminders:",
      "• Rates are subject to cargo classification, actual measurements, and weight verification at our China warehouse.",
      "• Final shipping fees will be based on warehouse-verified dimensions and weight.",
      "• Prohibited items include firearms, ammunition, explosives, illegal drugs, high-powered laser machines, and other prohibited or restricted goods.",
      "• Batteries, chemicals, liquids, and other sensitive cargo are subject to prior approval.",
      "",
      "Send us your shipment details so we can assist you further!",
      "",
      "💚💙 KargoDoor PH",
    ].join("\n")],
    ["follow-up", "Follow-Up", finishMessage([
      `Hi ${name}! 😊`,
      "",
      `Just following up on your ${service ? `${service} ` : ""}inquiry with KargoDoor PH.`,
      "",
      ...inquiry,
      "",
      "Next Steps:",
      "Would you still like us to prepare a quotation for your cargo? Just reply with your updated item details, dimensions or CBM, and weight when you’re ready.",
      "",
    ])],
    ["check-in", "Check-In", finishMessage([
      `Hi ${name}! 😊`,
      "",
      "We wanted to check if you still need help shipping your cargo from China to the Philippines.",
      "",
      "Next Steps:",
      "If you’re ready, please send us:",
      ...needed,
      "",
      "We’ll prepare your quotation right away.",
      "",
    ])],
  ] as const;
  return `<section><h2>Lead Messages</h2><p class="muted">Edit any message before copying it to Messenger, WhatsApp, Viber, or email.</p>${messages.map(([key, title, body]) => { const messageId = `lead-message-${id}-${key}`; return `<details class="customer-notification"><summary>${esc(title)}</summary><textarea id="${esc(messageId)}" aria-label="${esc(title)} lead message" style="min-height:220px;white-space:pre-wrap">${esc(body)}</textarea><div class="actions">${copyButton(messageId, `Copy ${title}`)}</div></details>`; }).join("")}${copyScript()}</section>`;
}

export async function leadsPage(request: Request, envOverride?: AdminEnv): Promise<Response> {
  try {
    const env = envOverride ?? ((await getCloudflareContext()).env as unknown as AdminEnv);
    const user = await authenticate(request, env);
    const db = env.ADMIN_DB, url = new URL(request.url), path = "/admin/leads";
    // Count for the red number next to Leads in the menu: leads not contacted yet.
    if (request.method === "GET" && url.searchParams.get("count") === "1") {
      const row = isRestrictedStaff(user) ? null : await db.prepare("SELECT COUNT(*) AS n FROM leads WHERE archived_at IS NULL AND contacted_status='No'").first<{ n: number }>();
      const followups = isRestrictedStaff(user) ? 0 : (await readDueFollowups(db)).length;
      return new Response(JSON.stringify({ toContact: Number(row?.n ?? 0), followups }), { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
    }
    if (request.method === "POST") {
      if (!canMutateAdmin(user)) throw new AdminError("Viewer access is read-only.", 403);
      const form = await request.formData();
      checkCsrf(env, user.id, path, String(form.get("csrf") ?? ""));
      const id = String(form.get("id") ?? ""), revision = String(form.get("revision") ?? ""), action = String(form.get("action") ?? "save");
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
      if (action.startsWith("followup-")) {
        if (!/^[\da-f-]{36}$/i.test(id)) throw new AdminError("Invalid lead.");
        const lead = await db.prepare("SELECT * FROM leads WHERE id=? AND archived_at IS NULL").bind(id).first<Row>();
        if (!lead) throw new AdminError("Lead not found.", 404);
        if (!("followup_step" in lead)) throw new AdminError("Follow-ups need database update 0055 first.", 409);
        const now = new Date().toISOString();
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
      const contactedStatus = String(form.get("contacted_status") ?? ""), contactMethod = String(form.get("contact_method") ?? ""), salesStatus = String(form.get("sales_status") ?? ""), leadStatus = String(form.get("lead_status") ?? "");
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
    const id = url.searchParams.get("id") ?? "";
    if (id) {
      if (!/^[\da-f-]{36}$/i.test(id)) throw new AdminError("Invalid lead ID.");
      const lead = await db.prepare("SELECT * FROM leads WHERE id=?").bind(id).first<Row>();
      if (!lead) throw new AdminError("Lead not found.", 404);
      const density = lead.density_kg_cbm === null ? "—" : `${Number(lead.density_kg_cbm).toFixed(2)} kg/CBM`;
      if (url.searchParams.get("archive") === "1") {
        if (!canMutateAdmin(user)) throw new AdminError("Viewer access is read-only.", 403);
        return page("Archive lead", `<section><h2>Archive ${esc(lead.lead_code)}</h2><p>This removes the lead from normal lists but retains it for reference.</p><div class="actions"><form method="post"><input type="hidden" name="csrf" value="${esc(csrfToken(env, user.id, path))}"><input type="hidden" name="id" value="${esc(id)}"><input type="hidden" name="revision" value="${esc(lead.updated_at)}"><input type="hidden" name="action" value="archive"><input type="hidden" name="confirm" value="yes"><button>Archive lead</button></form><a class="button" href="${path}?id=${esc(id)}">Cancel</a></div></section>`, user.name, 200, {}, true);
      }
      if (url.searchParams.get("delete") === "1") {
        if (!canMutateAdmin(user)) throw new AdminError("Viewer access is read-only.", 403);
        return page("Delete lead", `<section><h2>Delete ${esc(lead.lead_code)} permanently?</h2><p>This permanently removes this lead. This cannot be undone.</p><form method="post"><input type="hidden" name="csrf" value="${esc(csrfToken(env, user.id, path))}"><input type="hidden" name="id" value="${esc(id)}"><input type="hidden" name="revision" value="${esc(lead.updated_at)}"><input type="hidden" name="action" value="delete"><label>Type DELETE to confirm<input name="confirm" required autocomplete="off"></label><div class="actions"><button>Permanently delete lead</button><a class="button" href="${path}?id=${esc(id)}">Cancel</a></div></form></section>`, user.name, 200, {}, true);
      }
      const detailActions = canMutateAdmin(user) ? `${lead.archived_at ? "" : `<a class="button" href="${path}?id=${esc(id)}&archive=1">Archive</a>`}<a class="button" href="${path}?id=${esc(id)}&delete=1">Delete permanently</a>` : "";
      return page("Lead", `<section><div class="actions"><a class="button" href="${path}">Back</a><a class="button" href="/admin/quotations?new=1&lead_id=${encodeURIComponent(id)}">Create Quotation</a>${detailActions}</div>${lead.archived_at ? `<p class="notice">Archived ${esc(lead.archived_at)}</p>` : ""}${url.searchParams.get("saved") === "1" ? '<p class="notice">Changes saved.</p>' : ""}<dl><dt>Lead Code</dt><dd>${esc(lead.lead_code)}</dd><dt>Full Name</dt><dd>${esc(lead.full_name)}</dd><dt>Phone</dt><dd>${esc(lead.phone)}</dd><dt>Email</dt><dd>${esc(lead.email || "—")}</dd><dt>Item</dt><dd>${esc(leadItem(lead) || "—")}</dd><dt>Service</dt><dd>${esc(lead.service_type)}</dd><dt>CBM</dt><dd>${esc(lead.cbm)}</dd><dt>Weight</dt><dd>${esc(lead.weight_kg)} kg</dd><dt>Density</dt><dd>${esc(density)}</dd><dt>Estimated Rate</dt><dd>${pesos(lead.estimated_rate)}</dd><dt>Source</dt><dd>${esc(lead.source)}</dd><dt>Consent</dt><dd>${Number(lead.consent) ? "Yes" : "No"}</dd><dt>Created At</dt><dd>${esc(lead.created_at)}</dd><dt>Updated At</dt><dd>${esc(lead.updated_at)}</dd></dl></section>${followupStatusSection(lead, { path, csrf: csrfToken(env, user.id, path), canWrite: canMutateAdmin(user) })}${canMutateAdmin(user) ? leadMessages(lead) : ""}${lead.archived_at ? "" : `<section><h2>Manage lead</h2><form method="post" class="grid"><input type="hidden" name="csrf" value="${esc(csrfToken(env, user.id, path))}"><input type="hidden" name="id" value="${esc(lead.id)}"><input type="hidden" name="revision" value="${esc(lead.updated_at)}"><label>Contacted${select("contacted_status", lead.contacted_status, contacted)}</label><label>Contact Method${select("contact_method", lead.contact_method, methods)}</label><label>Sales Status${select("sales_status", lead.sales_status, sales)}</label><label>Lead Status${select("lead_status", lead.lead_status, lifecycle)}</label><label class="wide">Notes<textarea name="notes" maxlength="4000">${esc(lead.notes || "")}</textarea></label><p class="wide actions"><button>Save changes</button></p></form></section>`}`, user.name, 200, {}, canMutateAdmin(user));
    }
    const q = (url.searchParams.get("q") ?? "").trim(), service = url.searchParams.get("service") ?? "", contactedStatus = url.searchParams.get("contacted_status") ?? "", salesStatus = url.searchParams.get("sales_status") ?? "", leadStatus = url.searchParams.get("lead_status") ?? "";
    if (q.length > 160 || !["", "Sea Freight", "Air Freight"].includes(service) || !["", ...contacted].includes(contactedStatus) || !["", ...sales].includes(salesStatus) || !["", ...lifecycle].includes(leadStatus)) throw new AdminError("Invalid lead filter.");
    const [rowsResult, count] = await Promise.all([
      db.prepare("SELECT * FROM leads WHERE archived_at IS NULL AND (?='' OR service_type=?) AND (?='' OR contacted_status=?) AND (?='' OR sales_status=?) AND (?='' OR lead_status=?) AND (?='' OR instr(lower(full_name),lower(?))>0 OR instr(phone,?)>0 OR instr(lower(COALESCE(email,'')),lower(?))>0) ORDER BY created_at DESC LIMIT 100").bind(service, service, contactedStatus, contactedStatus, salesStatus, salesStatus, leadStatus, leadStatus, q, q, q, q).all<Row>(),
      db.prepare("SELECT COUNT(*) AS total FROM leads WHERE archived_at IS NULL AND sales_status='New'").first<Row>(),
    ]);
    const rows = rowsResult.results;
    const canWrite = canMutateAdmin(user);
    const due = isRestrictedStaff(user) ? [] : await readDueFollowups(db);
    const followupSaved = (url.searchParams.get("followup_saved") ?? "").slice(0, 200);
    const savedId = url.searchParams.get("saved") ?? "";
    const savedLead = savedId ? rows.find(lead => String(lead.id) === savedId) : undefined;
    const listQuery = new URLSearchParams(url.searchParams);
    listQuery.delete("saved");
    const returnTo = [...listQuery].length ? `?${listQuery}` : "list";
    const leadForms = rows.map(lead => `<form id="lead-${esc(lead.id)}" method="post"><input type="hidden" name="csrf" value="${esc(csrfToken(env, user.id, path))}"><input type="hidden" name="id" value="${esc(lead.id)}"><input type="hidden" name="revision" value="${esc(lead.updated_at)}"><input type="hidden" name="return_to" value="${esc(returnTo)}"></form>`).join("");
    return page("Leads", `${isRestrictedStaff(user) ? "" : followupsSection(due, { path, csrf: csrfToken(env, user.id, path), canWrite, leadItem, saved: followupSaved })}<style>.leads-table{padding-bottom:8px}.leads-table table{min-width:1600px}.leads-table th{white-space:nowrap}.leads-table td{min-width:110px}.leads-table td:first-child{min-width:150px}.leads-table td:nth-child(5){min-width:160px}.leads-table td:nth-child(6){min-width:130px}.leads-table td:nth-child(12){min-width:220px}.leads-table select,.leads-table input{margin:0;padding:7px;min-width:110px}.leads-table button{padding:8px 12px;white-space:nowrap}.leads-table tr.lead-saved td{background:#e9f9ee}.leads-table tr.lead-dirty td{background:#fff7e0}</style><section><h2>Website calculator inquiries <span class="notice">New Leads: ${esc(count?.total ?? 0)}</span></h2><form method="get" class="search"><label>Search name, phone, or email<input name="q" value="${esc(q)}"></label><label>Service<select name="service"><option value="">All</option><option${service === "Sea Freight" ? " selected" : ""}>Sea Freight</option><option${service === "Air Freight" ? " selected" : ""}>Air Freight</option></select></label><label>Contacted<select name="contacted_status"><option value="">All</option>${contacted.map(x => `<option${contactedStatus === x ? " selected" : ""}>${x}</option>`).join("")}</select></label><label>Sales<select name="sales_status"><option value="">All</option>${sales.map(x => `<option${salesStatus === x ? " selected" : ""}>${x}</option>`).join("")}</select></label><label>Lead Status<select name="lead_status"><option value="">All</option>${lifecycle.map(x => `<option${leadStatus === x ? " selected" : ""}>${x}</option>`).join("")}</select></label><button>Filter</button><a href="${path}">Clear</a></form>${savedLead ? `<p class="notice" role="status">Saved ${esc(savedLead.full_name)} (${esc(savedLead.lead_code)}).</p>` : ""}<p class="muted">Changing Contacted, Contact Method, Sales or Lead Status saves right away. For Notes, type then press Enter or Save. Scroll sideways to see every lead field.</p><script src="/admin-leads-autosave.js" defer></script>${leadForms}<div class="table leads-table"><table><thead><tr><th>Name</th><th>Phone</th><th>Email</th><th>Item</th><th>Service</th><th>Cargo</th><th>Estimated Rate</th><th>Contacted</th><th>Contact Method</th><th>Sales</th><th>Lead Status</th><th>Notes</th><th>Date</th><th>Action</th></tr></thead><tbody>${rows.map(lead => { const form = `lead-${String(lead.id)}`; return `<tr${savedLead === lead ? ' class="lead-saved"' : ""}><td><a href="${path}?id=${esc(lead.id)}">${esc(lead.full_name)}</a><br><small>${esc(lead.lead_code)}</small></td><td>${esc(lead.phone)}</td><td>${esc(lead.email || "—")}</td><td>${esc(leadItem(lead) || "—")}</td><td>${esc(lead.service_type)}</td><td>${esc(lead.cbm)} CBM<br>${esc(lead.weight_kg)} kg${lead.density_kg_cbm === null ? "" : `<br>${Number(lead.density_kg_cbm).toFixed(2)} kg/CBM`}</td><td>${pesos(lead.estimated_rate)}</td><td>${inlineSelect(form, "contacted_status", lead.contacted_status, contacted, !canWrite)}</td><td>${inlineSelect(form, "contact_method", lead.contact_method, methods, !canWrite)}</td><td>${inlineSelect(form, "sales_status", lead.sales_status, sales, !canWrite)}</td><td>${inlineSelect(form, "lead_status", lead.lead_status, lifecycle, !canWrite)}</td><td><input form="${esc(form)}" name="notes" value="${esc(lead.notes || "")}" maxlength="4000"${canWrite ? "" : " disabled"}></td><td>${esc(lead.created_at)}</td><td><button form="${esc(form)}"${canWrite ? "" : " disabled"}>Save</button></td></tr>`; }).join("") || '<tr><td colspan="14">No leads found.</td></tr>'}</tbody></table></div></section>`, user.name, 200, {}, canWrite);
  } catch (error) {
    const err = error instanceof AdminError ? error : new AdminError("Leads are unavailable.", 500);
    return page("Leads", `<p class="notice">${esc(err.message)}</p>`, "", err.status);
  }
}
