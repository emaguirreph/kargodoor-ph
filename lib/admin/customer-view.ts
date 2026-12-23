import { copyButton, copyScript } from "./shipping-instructions";
import { esc } from "./ui";

/** Compact customer page (Em, 2026-12-22): details on top, three small cards in a row, then the setup message. */
export const customerViewCss = `<style>
.customer-page{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px;align-items:stretch}
.customer-page>*{grid-column:1/-1;margin:0!important}
.customer-page>section{padding:14px 18px;border-top:5px solid #1356c9;background:#f1f6ff;animation:none}
.customer-page>.client-source,.customer-page>.customer-portal-access{grid-column:auto}
.customer-page:has(>.client-source .table){grid-template-columns:repeat(2,minmax(0,1fr))}
.customer-page:has(>.client-source .table)>.client-source{grid-column:1/-1}
.customer-page>.client-source{border-top-color:#55a430;background:#f2faec}
.customer-page>.customer-portal-access{border-top-color:#f08a24;background:#fff7ec!important}
.customer-page>#email-verification{border-top-color:#7b4bd1;background:#f6f1ff!important}
.customer-page h2{font-size:1.15rem!important;margin:0}
.customer-page .customer-profile-header{align-items:center;padding:0;border:0}
.customer-page .customer-profile-header h2{font-size:1.45rem!important}
.customer-page .customer-profile-header p{margin:0}
.customer-page .customer-detail-grid{grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:8px 18px;margin:10px 0 0}
.customer-page .customer-detail-item,.customer-page .customer-detail-item.wide{grid-column:auto;padding:0;border:0}
.customer-page .customer-detail-item dd{margin:0;font-weight:700;overflow-wrap:anywhere}
.customer-page .customer-detail-item dd small{font-weight:400}
.customer-page .actions{gap:8px;margin:12px 0 0}
.customer-page .actions>a:not(.button),.customer-page .button,.customer-page button:not(.k-copy-icon){display:inline-flex;align-items:center;justify-content:center;min-height:40px;padding:7px 16px;font-size:1rem}
.customer-page .compact-record-details .actions>:not(.customer-edit),.customer-page .client-source>.actions>a,.customer-page .customer-disable{background:#fff!important;color:var(--k-blue);border:1px solid #c5d3ea;box-shadow:none}
.customer-page .compact-record-details .actions>.customer-archive,.customer-page .customer-disable{color:#b42318}
.customer-page .customer-portal-access{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center;align-content:flex-start}
.customer-page .customer-portal-main{display:contents}
.customer-page .customer-portal-main>*{order:2;flex:1 0 100%;min-width:0;max-width:100%;margin:0;overflow-wrap:anywhere}
.customer-page .customer-portal-main>h2{order:0;flex:1 1 auto}
.customer-page .customer-portal-status{order:1;text-align:left}
.customer-page .customer-portal-status dt{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
.customer-page .customer-portal-status dd{margin:0;font-size:.95rem}
.customer-page .customer-portal-actions{gap:8px}
.customer-page .customer-portal-actions form{margin:0}
.customer-page .email-otp-form{display:flex;flex-wrap:wrap;gap:8px;align-items:flex-end}
.customer-page .email-otp-form input{margin:4px 0 0;padding:8px}
.customer-page .client-source .table{margin-top:12px}
.customer-page .client-source>p{margin:10px 0 0}
.customer-page>.customer-setup{display:grid;grid-template-columns:minmax(240px,340px) minmax(0,1fr);gap:12px 20px;align-items:start}
.customer-page .customer-setup p{margin:6px 0 0}
.customer-page .customer-setup textarea{display:block;margin:0;min-height:0;font-size:1rem;line-height:1.4;field-sizing:content;white-space:pre-wrap}
@media(max-width:1100px){.customer-page{grid-template-columns:repeat(2,minmax(0,1fr))}.customer-page>.client-source{grid-column:1/-1}.customer-page>.customer-setup{grid-template-columns:minmax(0,1fr)}}
@media(max-width:760px){.customer-page>.client-source,.customer-page>.customer-portal-access,.customer-page:has(>.client-source .table)>.customer-portal-access{grid-column:1/-1}.customer-page .customer-profile-header{flex-flow:row wrap}.customer-page .customer-detail-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.customer-page .customer-detail-item.wide{grid-column:1/-1}}
@media(max-width:520px){.customer-page .compact-record-details .actions{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}.customer-page .compact-record-details .actions>*{width:100%;padding:7px 8px;text-align:center;line-height:1.2}.customer-page .client-source>.actions>a{width:auto}}
</style>`;

/** The account setup message, tall enough to read without scrolling inside the box. */
export function accountSetupSection(boxId: string, message: string): string {
  return `<section class="customer-setup"><div><h2>Send Account Setup</h2><p class="muted">Send this first so the customer has their Account/Cargo Code and portal login before their supplier ships any package. Click Create Customer Account or Generate New Temporary Password above, and the same message appears with the temporary password filled in, with <strong>Open WhatsApp</strong> and <strong>Send email</strong> buttons.</p><div class="actions">${copyButton(boxId, "Copy account setup message")}</div></div><textarea id="${esc(boxId)}" readonly aria-label="Account setup message" rows="${message.split("\n").length + 1}">${esc(message)}</textarea>${copyScript()}</section>`;
}
