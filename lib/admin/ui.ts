import type { RecordData } from "./validation";
import { secureHeaders } from "./security";
import { ADMIN_SKIN_CSS } from "./skin";
export const esc = (v: unknown) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
export const pesos = (v: unknown) =>
  new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" }).format(
    Number(v ?? 0) / 100,
  );
/** Quote amounts: no ".00" when the amount is whole pesos (Em, 2026-12-13). */
export const quotePesos = (v: unknown) => {
  const centavos = Number(v ?? 0);
  const digits = Number.isInteger(centavos / 100) ? 0 : 2;
  return new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP", minimumFractionDigits: digits, maximumFractionDigits: digits }).format(centavos / 100);
};
/** Small label saying whether a Ni Hao cost is the system estimate or Ni Hao's actual quote. */
export const niHaoSourceTag = (source: unknown) =>
  source === "estimate"
    ? `<span class="nihao-tag nihao-tag-estimate" style="display:inline-block;font-size:.88rem;padding:1px 8px;border-radius:999px;background:#fff4d6;color:#9a5b00">Estimate</span>`
    : source === "actual"
      ? `<span class="nihao-tag nihao-tag-actual" style="display:inline-block;font-size:.88rem;padding:1px 8px;border-radius:999px;background:#e3f5ea;color:#1d6b3a">Ni Hao actual</span>`
      : "";
/** Tabs shared by pages that sit under one menu item. The current tab is marked by admin-skin.js. */
export function pageTabs(title: string, canWrite: boolean) {
  const groups: [string[], [string, string][]][] = [
    [["Quotations", "Quotation", "Bulk Quotation", "Edit quotation"], [
      ["/admin/quotations", "Quotations"],
      ["/admin/quotations?new=1", "Add quotation"],
      ...(canWrite ? [["/admin/bulk-intake", "Bulk Quotation"] as [string, string]] : []),
      ["/admin/quotations?new=1&fcl=1", "FCL Quotation"],
    ]],
    [["Money", "Reports & BIR", "Account numbers"], [
      ["/admin/finance/ledger", "Money"],
      ["/admin/finance/reports", "Reports & BIR"],
      ["/admin/finance/accounts", "Account numbers"],
    ]],
    [["Rates & Pricing Guide", "Ni Hao Rates"], [["/admin/rates-guide", "Rates & Pricing"], ["/admin/nihao-rates", "Ni Hao Rates"]]],
    [["Customers", "Customer sign-ups"], canWrite ? [["/admin/customers", "Customers"], ["/admin/customers?signups=1", "Sign-ups"]] : []],
  ];
  const group = groups.find(([titles]) => titles.includes(title));
  if (!group || group[1].length < 2) return "";
  return `<nav class="admin-subtabs" aria-label="${esc(title)} pages">${group[1].map(([href, label]) => `<a href="${esc(href)}">${esc(label)}</a>`).join("")}</nav>`;
}

export function page(
  title: string,
  body: string,
  user = "",
  status = 200,
  extra: Record<string, string> = {},
  canWrite = true,
  staff = false,
) {
  const cleanBackground = ["Customers", "Shipments", "Quotations", "Invoices"].includes(title);
  const navigation = staff
    ? `<a class="admin-nav-link" href="/admin/quotations">Quotations</a><div class="admin-nav-heading">Expenses</div><a class="admin-nav-link" href="/admin/finance/expenses">My Expenses</a><div class="admin-nav-heading">Account</div><a class="admin-nav-link" href="/cdn-cgi/access/logout">Sign Out</a>`
    : `<a class="admin-nav-link admin-nav-leads" href="/admin/dashboard">Dashboard<span class="nav-count" data-attention-count hidden></span></a><div class="admin-nav-heading">Customers &amp; Cargo</div><a class="admin-nav-link admin-nav-leads" href="/admin/bookings">Bookings<span class="nav-count" data-bookings-count hidden></span></a><a class="admin-nav-link admin-nav-leads" href="/admin/leads">Leads<span class="nav-count" data-leads-count hidden></span></a><a class="admin-nav-link" href="/admin/quotations" data-also="/admin/bulk-intake">Quotations</a><a class="admin-nav-link admin-nav-leads" href="/admin/customers">Customers<span class="nav-count" data-signups-count hidden></span></a><a class="admin-nav-link" href="/admin/shipments" data-also="/admin/nihao-upload">Shipments</a><div class="admin-nav-heading">Billing &amp; Finance</div><a class="admin-nav-link" href="/admin/finance/ledger" data-also="/admin/finance/reports /admin/finance/accounts /admin/finance/cash /admin/import-export">Money</a><a class="admin-nav-link admin-nav-leads" href="/admin/invoices">Invoices &amp; Payments<span class="nav-count" data-proofs-count hidden></span></a><a class="admin-nav-link" href="/admin/finance/expenses">Expenses</a><div class="admin-nav-heading">Admin &amp; Tools</div><a class="admin-nav-link" href="/admin/rates-guide" data-also="/admin/nihao-rates">Pricing</a>${canWrite ? '<a class="admin-nav-link" href="/admin/activity">Activity Log</a>' : ""}<div class="admin-nav-heading">Marketing</div><a class="admin-nav-link" href="/admin/inquiry-sources">Inquiry Sources</a><a class="admin-nav-link" href="/admin/fb-posts">FB Posts</a><a class="admin-nav-link" href="/admin/insights">Blog</a><div class="admin-nav-heading">Account</div><a class="admin-nav-link" href="/cdn-cgi/access/logout">Sign Out</a>`;
  // Pages that used to be their own menu items are tabs at the top of the page (Em, 2026-11-04).
  const tabs = pageTabs(title, canWrite && !staff);
  if (tabs) body = tabs + body;
  const hasPageBackLink = /(?:←\s*Back|>Back<)/.test(body);
  const backControl = user && !hasPageBackLink
    ? `<p class="admin-page-back"><button type="button" data-admin-page-back>← Back</button></p>`
    : "";
  // Always load the back script so every admin page is recorded in the tab's trail.
  body = (user ? '<script src="/admin-page-back.js" defer></script>' : "") + '<script src="/admin-filters-button.js" defer></script><script src="/admin-message-panes.js" defer></script><script src="/admin-copy-icons.js" defer></script>' + body;
  body = '<style>.customer-notification[open] summary::after{transform:translateY(-50%) rotate(90deg)}.record-identifier{font-weight:700;text-decoration:none;border-bottom:1px solid transparent;border-radius:4px}.record-identifier:hover,.record-identifier:focus-visible{color:#043f86;background:#e7f4fc;border-bottom-color:currentColor}</style>' + body;
  body = `<style>@media(min-width:761px){main:has(.admin-shell){width:100%;max-width:none;padding-left:16px;padding-right:16px}.admin-shell{grid-template-columns:200px minmax(0,1fr);gap:16px}.admin-sidebar{padding:14px}.admin-brand{font-size:1.1rem;margin-bottom:16px}.admin-nav{gap:5px}.admin-nav-group{gap:3px}.admin-nav-heading{font-size:.88rem;margin:14px 0 3px}.admin-nav-link{padding:8px 9px;font-size:1.04rem}.admin-nav-sub{padding:6px 9px 6px 18px;font-size:1rem}}.admin-content form.grid{gap:14px}.admin-content form.grid>section{padding:18px;margin-bottom:0}.compact-record-form{padding:18px;margin-bottom:14px}.compact-record-form .grid{gap:12px}.compact-record-form label{font-size:1rem}.compact-record-form input,.compact-record-form select,.compact-record-form textarea{padding:8px;margin-top:4px}.compact-record-details{padding:18px;margin-bottom:14px}.compact-details-grid{grid-template-columns:repeat(2,minmax(0,1fr) minmax(0,1.4fr));gap:8px 16px}.compact-details-grid dt{font-size:1rem}.compact-details-grid dd{font-size:1.04rem}.customer-profile-header{display:flex;justify-content:space-between;gap:16px;align-items:start;padding-bottom:14px;border-bottom:1px solid #d5e4ed}.customer-profile-header h2{margin:0}.customer-account-badge{display:inline-block;background:#e7f4fc;border-radius:999px;padding:5px 10px;font-size:.94rem;font-weight:700;white-space:nowrap}.customer-detail-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 24px;margin:12px 0 0}.customer-detail-item{padding:11px 0;border-bottom:1px solid #d5e4ed;min-width:0}.customer-detail-item.wide{grid-column:1/-1}.customer-detail-item dt{font-size:1rem;color:#3d3d3a}.customer-detail-item dd{font-size:1.04rem;margin:2px 0 0}.customer-portal-access{display:grid;grid-template-columns:minmax(0,1fr) minmax(160px,.42fr);gap:18px 32px;align-items:start;padding:18px;background:#e7f4fc}.customer-portal-access h2{margin:0}.customer-portal-main .muted{margin-top:4px}.customer-portal-actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:12px}.customer-portal-status{display:block;margin:0;text-align:right}.customer-portal-status dt{font-size:1rem;color:#3d3d3a}.customer-portal-status dd{margin:2px 0 0;font-weight:700}.shipment-detail-sections,.quotation-detail-cards{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}.shipment-detail-section,.quotation-detail-card{padding:14px;margin:0}.shipment-detail-section h2,.quotation-detail-card h2{font-size:1.06rem;margin:0 0 10px}.shipment-detail-grid,.quotation-detail-grid{display:grid;grid-template-columns:1fr;gap:9px;margin:0}.shipment-detail-item,.quotation-detail-item{min-width:0}.shipment-detail-item dt,.quotation-detail-item dt{font-size:1rem;color:#3d3d3a}.shipment-detail-item dd,.quotation-detail-item dd{font-size:1.04rem;margin:1px 0 0}.quotation-detail-view{margin:0;padding:0;border:0;background:transparent}.quotation-meta{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin:0 0 12px}.quotation-meta .quotation-detail-item{padding:12px 14px;border:1px solid #c6ddeb;border-radius:10px;background:#fff}.quotation-total{padding-top:10px;border-top:1px solid #d5e4ed}.quotation-total dd{font-size:1.1rem;font-weight:700}.quotation-internal-card{background:#fff0f5;border-color:#f2abc0}@media(max-width:900px){.shipment-detail-sections,.quotation-detail-cards{grid-template-columns:1fr}.shipment-detail-grid,.quotation-detail-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px 16px}}@media(max-width:760px){.compact-details-grid,.customer-detail-grid,.shipment-detail-grid,.quotation-detail-grid,.quotation-meta{grid-template-columns:1fr}.compact-details-grid dt{margin-top:8px}.customer-detail-item.wide{grid-column:auto}.customer-profile-header{flex-direction:column}.customer-portal-access{grid-template-columns:1fr}.customer-portal-status{text-align:left}}</style>${body}`;
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="icon" href="/kargodoor-admin-icon.png" type="image/png"><link rel="apple-touch-icon" href="/kargodoor-admin-icon.png"><link rel="manifest" href="/manifest.webmanifest"><title>${esc(title)} | KargoDoor Admin</title><style>
@font-face{font-family:Inter;src:url('/fonts/inter-400.woff2')}*{box-sizing:border-box}html{overflow-x:hidden}body{margin:0;background:${cleanBackground ? "#ffffff" : "#eef8ff"};color:#154876;font:16px/1.5 Inter,Arial,sans-serif}main{width:min(1440px,100%);margin:24px auto;padding:24px}header{display:flex;gap:20px;align-items:center;flex-wrap:wrap;margin-bottom:20px}header img{width:92px;height:72px;object-fit:contain}header p{margin:0}h1{font-size:1.8rem;line-height:1.2;margin:0 0 8px;overflow-wrap:anywhere}h2{font-size:1.2rem;overflow-wrap:anywhere}.admin-shell{display:grid;grid-template-columns:240px minmax(0,1fr);gap:24px}.admin-sidebar{background:#154876;border-radius:12px;padding:20px;align-self:start;position:sticky;top:20px;color:white}.admin-sidebar a{color:white;text-decoration:none}.admin-sidebar a:hover{background:#1d5b8c;text-decoration:none}.admin-brand{display:block;font-size:1.3rem;font-weight:700;margin-bottom:22px}.admin-nav{display:flex;flex-direction:column;gap:8px}.admin-nav-group{display:flex;flex-direction:column;gap:5px}.admin-nav-heading{font-size:.9rem;text-transform:uppercase;letter-spacing:.05em;color:#c6dce9;margin:18px 0 5px}.admin-nav-link{display:block;padding:10px 12px;border-radius:7px;font-size:1.12rem}.admin-nav-sub{display:block;padding:7px 12px 7px 28px;font-size:1.06rem}.admin-content,.admin-content>*{min-width:0}.admin-page-back{margin:0 0 14px}.admin-page-back button{background:white;color:#0753ad;border:1px solid #94b3c7;padding:8px 13px}.mobile-nav-checkbox,.mobile-nav-toggle{display:none}a{color:#0753ad;text-underline-offset:3px}section,.card{background:white;border:1px solid #c6dce9;border-radius:12px;padding:24px;margin-bottom:20px}.cards{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:16px}.finance-summary-cards{grid-template-columns:repeat(5,minmax(0,1fr))}.card{padding:20px}.card strong{display:block;font-size:1.8rem;overflow-wrap:anywhere;margin-top:12px}.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:18px}label{display:block;font-size:1.06rem;font-weight:600}input,select,textarea{width:100%;font:inherit;color:inherit;border:1px solid #94b3c7;border-radius:6px;padding:10px;margin-top:6px;background:white}textarea{min-height:100px;resize:vertical}.k-readonly{background:#f2f7fb;color:#3d3d3a}input:focus,select:focus,textarea:focus,button:focus,a:focus{outline:3px solid #0099cf;outline-offset:3px}button,.button{display:inline-block;border:0;background:#0753ad;color:white;font:inherit;border-radius:7px;padding:11px 20px;cursor:pointer;text-decoration:none}.actions{display:flex;flex-wrap:wrap;align-items:center;gap:18px;margin-top:20px}.admin-collapsible{padding:0}.admin-collapsible>summary{list-style:none;cursor:pointer;font-weight:700;padding:18px 24px;position:relative}.admin-collapsible>summary::-webkit-details-marker{display:none}.admin-collapsible>summary::after{content:"›";position:absolute;right:24px;font-size:1.35rem;transition:transform .15s ease}.admin-collapsible[open]>summary::after{transform:rotate(90deg)}.admin-collapsible>section{border:0;border-radius:0;margin:0;border-top:1px solid #c6dce9}.customer-notification{border-bottom:1px solid #d5e4ed;margin:0}.customer-notification:first-of-type{border-top:1px solid #d5e4ed}.customer-notification summary{list-style:none;cursor:pointer;font-weight:600;padding:14px 8px;position:relative;padding-right:36px}.customer-notification summary::-webkit-details-marker{display:none}.customer-notification summary::after{content:'›';position:absolute;right:10px;top:50%;transform:translateY(-50%);font-size:1.35rem;color:#3d3d3a;transition:transform .15s ease}.customer-notification[open] summary{color:#0753ad}.customer-notification textarea{margin-top:8px}.customer-notification .actions{margin:10px 0 16px}.search{display:flex;align-items:end;gap:16px;flex-wrap:wrap}.search label{flex:1;min-width:170px}.notice{background:#e7f4fc;border:1px solid #87afc6;padding:16px;border-radius:8px;overflow-wrap:anywhere}.table{max-width:100%;overflow:auto;-webkit-overflow-scrolling:touch}table{width:100%;border-collapse:collapse;text-align:left}th,td{padding:14px 10px;border-bottom:1px solid #d5e4ed;vertical-align:top;overflow-wrap:anywhere}th{font-size:1rem}dl{display:grid;grid-template-columns:180px minmax(0,1fr);gap:12px}dt{font-weight:bold}dd{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}.muted{color:#3d3d3a}.wide{grid-column:1/-1}@media(max-width:760px){main{padding:14px;margin:0 auto}header{gap:12px;margin:8px 0 16px}header img{width:72px;height:56px}h1{font-size:1.55rem}.admin-shell{grid-template-columns:1fr;gap:16px}.admin-sidebar{position:static;padding:12px;border-radius:10px}.admin-brand{display:inline-block;margin:0;font-size:1.1rem}.mobile-nav-toggle{display:block;cursor:pointer;font-weight:700;margin-top:10px;padding:11px 12px;border:1px solid #87afc6;border-radius:7px;min-height:44px}.admin-nav{display:none;margin-top:10px;padding-top:8px;border-top:1px solid #4d7899}.mobile-nav-checkbox:checked~.admin-nav{display:flex}.admin-nav-link{padding:11px 12px;min-height:44px;font-size:1.06rem}.admin-nav-sub{padding:9px 12px 9px 28px;min-height:40px;font-size:1.04rem}.admin-nav-heading{margin:14px 0 2px}.cards,.grid,.finance-summary-cards{grid-template-columns:1fr}section,.card{padding:18px}.actions{align-items:stretch;gap:10px}.actions button,.actions .button,.actions form{min-height:44px}.search{gap:10px}.search label{min-width:100%}.table table{min-width:680px}dl{grid-template-columns:1fr;gap:5px}dd{margin-bottom:12px}}@media(max-width:600px){.dashboard-snapshot,.finance-summary-cards,.finance-shipping-cards{grid-template-columns:1fr!important}.dashboard-actions,.message-template-header{align-items:stretch!important;flex-direction:column}.dashboard-actions .button,.message-template-header button{width:100%}}@media(max-width:520px){main{padding:10px}header img{width:62px;height:48px}h1{font-size:1.4rem}section,.card{padding:14px}.actions button,.actions .button,.actions form,.search button{width:100%}th,td{padding:11px 8px}}
</style><style>@media(min-width:761px){html body .search .filters-toggle{display:none!important}}@media(max-width:760px){.search.has-filters:not(.filters-open)>:not(.filters-keep){display:none!important}.search.has-filters{display:flex;flex-wrap:wrap;gap:8px 10px}.search.has-filters>label:first-of-type{flex:1 1 100%}.search.has-filters>button{flex:1 1 calc(50% - 10px);width:auto}html body .search.has-filters>.filters-toggle{display:inline-flex;align-items:center;justify-content:center;background:#fff;color:#0753ad;border:1px solid #c5d3ea;box-shadow:none}.table{overflow-x:auto;-webkit-overflow-scrolling:touch}.table table{min-width:900px}.table th,.table td{overflow-wrap:normal;word-break:normal}}</style><style>${ADMIN_SKIN_CSS}</style><script src="/admin-skin.js" defer></script></head><body><main><header><img src="/assets/kargodoor-logo-admin.webp" alt="KargoDoor PH" width="300" height="111"><div><h1>${esc(title)}</h1><p>${esc(user)}</p></div></header>${user ? `<div class="admin-shell"><aside class="admin-sidebar" aria-label="Admin navigation"><span class="admin-brand">KargoDoor Admin</span><input class="mobile-nav-checkbox" type="checkbox" id="admin-nav-toggle"><label class="mobile-nav-toggle" for="admin-nav-toggle">☰ Menu</label><nav class="admin-nav">${navigation}</nav></aside><div class="admin-content">${backControl}${body}</div></div>` : body}</main></body></html>`,
    {
      status,
      headers: {
        ...secureHeaders,
        "Content-Type": "text/html; charset=utf-8",
        ...extra,
      },
    },
  );
}
export function input(
  key: string,
  label: string,
  values: RecordData,
  type = "text",
  required = false,
  max = 160,
  step?: string,
) {
  const raw = values[key];
  const value =
    ["shipping_charge", "delivery_charge", "nihao_cost"].includes(key) &&
    typeof raw === "number"
      ? (raw / 100).toFixed(2)
      // Delivery starts at 0 until staff type the real fee (Em, 2026-12-13).
      : key === "delivery_charge" && (raw === undefined || raw === null || raw === "")
        ? "0"
        : raw;
  const numericAttributes = type === "number"
    ? `min="0" step="${esc(step ?? "0.001")}"`
    : "";
  // Codes are always capital letters: show them capital while typing too.
  const codeAttributes = ["tracking_number", "customer_code", "cargo_code"].includes(key)
    ? 'autocapitalize="characters" style="text-transform:uppercase"'
    : "";
  return `<label>${esc(label)}${required ? " *" : ""}<input name="${key}" type="${type}" value="${esc(value)}" ${required ? "required" : ""} maxlength="${max}" ${numericAttributes} ${codeAttributes}></label>`;
}
export function select(
  key: string,
  label: string,
  values: RecordData,
  options: readonly string[],
) {
  return `<label>${esc(label)} *<select name="${key}" required>${options.map((v) => `<option value="${esc(v)}"${values[key] === v ? " selected" : ""}>${esc(v)}</option>`).join("")}</select></label>`;
}
export function hidden(key: string, value: unknown) {
  return `<input type="hidden" name="${key}" value="${esc(value)}">`;
}
