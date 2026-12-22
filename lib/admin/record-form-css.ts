/** Numbered cards, money in / money out boxes and the pinned save bar, shared by the shipment and quotation forms. */
export const shipmentMoneyCss = `<style>
.shipment-money{border:1.5px solid;border-radius:16px;padding:20px 22px}
.shipment-money>h3{margin:0 0 14px;font-size:1.15rem;display:flex;align-items:center;flex-wrap:wrap;gap:10px}
.shipment-money-tag{font-size:.88rem;font-weight:800;letter-spacing:.06em;text-transform:uppercase;border-radius:999px;padding:3px 10px;color:#fff}
.shipment-money input:not(.k-readonly),.shipment-money select,.shipment-money textarea{background:#fff}
.shipment-pay-box{margin-top:18px;padding:16px 18px;border:1.5px solid;border-radius:12px;background:#fff;scroll-margin-top:20px}
.shipment-pay-box h4{margin:0 0 4px;font-size:1.06rem}
.shipment-pay-box>p{font-size:1rem}
.shipment-money-kd{background:#e8f6ec;border-color:#a9dbb8}
.shipment-money-kd>h3,.shipment-money-kd h4{color:#17643a}
.shipment-money-kd .shipment-money-tag{background:#1d8a46}
.shipment-money-kd .shipment-pay-box{border-color:#a9dbb8}
html body .shipment-money-kd .shipment-pay-box button{background:linear-gradient(135deg,#17643a,#1d8a46);box-shadow:0 10px 20px -12px rgba(23,100,58,.8)}
.shipment-money-nh{background:#fdecec;border-color:#f0aaa4}
.shipment-money-nh>h3,.shipment-money-nh h4{color:#a3261f}
.shipment-money-nh .shipment-money-tag{background:#c62828}
.shipment-money-nh .shipment-pay-box{border-color:#f0aaa4}
html body .shipment-money-nh .shipment-pay-box button{background:linear-gradient(135deg,#a3261f,#d33a2c);box-shadow:0 10px 20px -12px rgba(163,38,31,.8)}
@media(max-width:520px){.shipment-money{padding:14px}.shipment-pay-box{padding:12px}}
/* Special discount: [₱ off | % off] + amount, a red warning under 10% margin and the "Save anyway" tick. */
.special-discount-row{display:grid;grid-template-columns:minmax(92px,auto) minmax(0,1fr);gap:8px}
.special-discount-row select,.special-discount-row input{margin-top:6px}
.special-discount-warning{margin:8px 0 0;padding:9px 12px;border-radius:10px;background:#fdecec;border:1px solid #f0aaa4;color:#a3261f;font-size:1rem;font-weight:600}
.special-discount-confirm{display:flex!important;align-items:flex-start;gap:8px;margin-top:8px;font-size:1rem;font-weight:600;color:#a3261f}
.special-discount-confirm input{width:auto;margin:3px 0 0;flex:none}
.special-discount [hidden]{display:none!important}
.compact-record-form label[hidden]{display:none!important}
/* Phone: one column that never grows wider than the screen (a wide table used to stretch it). */
@media(max-width:760px){.compact-record-form .grid{grid-template-columns:minmax(0,1fr)!important}.compact-record-form .grid>*{min-width:0}
.shipment-payments-received .table table{min-width:0!important}.shipment-payments-received thead{display:none}
.shipment-payments-received tr{display:grid;grid-template-columns:auto 1fr;gap:2px 12px;padding:10px 0;border-bottom:1px solid #d5e4ed}
.shipment-payments-received td{display:contents}.shipment-payments-received td::before{content:attr(data-label);font-size:.88rem;color:#374151;align-self:center}
.nihao-file-pick input{max-width:100%}}
/* Cards: customer, shipment (where and when, measurements), then money in and money out side by side. */
.shipment-card{position:relative;padding:16px 18px;border:1px solid #d5e4ed;border-radius:14px;background:#fff}
.shipment-card>h3{margin:0 0 12px;font-size:1.1rem;color:#0753ad}
.shipment-card-part{margin-top:16px;padding:14px 16px;border:1px solid #dfe8f3;border-radius:12px;background:#fafcff}
.shipment-card-part>h4{margin:0 0 10px;font-size:1.06rem}
.shipment-card .shipment-cargo-note{margin:0 0 12px}
.shipment-customer-name{margin:0;font-size:1.1rem;font-weight:700;color:#1f2937;padding-right:140px;overflow-wrap:anywhere}
.shipment-customer-find[open]{margin-top:12px}
/* Dropdowns drawn the same in every browser: Safari's own style is short, grey and glossy. */
html body .admin-content section.compact-record-form select{appearance:none;-webkit-appearance:none;min-height:36px;padding-right:32px;background-image:linear-gradient(45deg,transparent 50%,currentColor 50%),linear-gradient(135deg,currentColor 50%,transparent 50%);background-position:right 17px center,right 12px center;background-size:5px 5px,5px 5px;background-repeat:no-repeat}
.compact-record-form .grid input:not([type=checkbox]):not([type=file]){min-height:36px}
.compact-record-form .special-discount-row :is(select,input){margin-top:3px;padding:6px 10px;font-size:1rem;font-weight:500;color:#1f2937}.compact-record-form .special-discount-row select{padding-right:28px}
.special-discount>small{font-size:.88rem;font-weight:500}
/* Compact: short fields share a row, small gaps, small help text. */
.compact-record-form .shipment-card .grid,.compact-record-form .shipment-money .grid{gap:8px 12px}
.compact-record-form>form>.grid,.shipment-money-row{gap:10px}
@media(min-width:761px){.shipment-card .grid{grid-template-columns:repeat(3,minmax(0,1fr))}.shipment-card .shipment-identity{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(min-width:1100px){.shipment-card .shipment-identity{grid-template-columns:repeat(4,minmax(0,1fr))}}
.shipment-identity+.grid{margin-top:8px}
@container(min-width:640px){.compact-record-form .shipment-money .grid{grid-template-columns:repeat(3,minmax(0,1fr))}
.compact-record-form .shipment-money #customer-payment .grid{grid-template-columns:repeat(4,minmax(0,1fr))}}
.shipment-card{padding:12px 14px}.shipment-card>h3{margin-bottom:8px;font-size:1.06rem}
.shipment-card-part{margin-top:10px;padding:10px 12px}.shipment-card-part>h4{margin-bottom:6px;font-size:1rem}
.shipment-customer-line>h3,.shipment-customer-line>.shipment-customer-name{display:inline-block;margin:0 12px 0 0;font-size:1.06rem}
.shipment-customer-line>.shipment-customer-find>summary{top:12px;right:14px}
.shipment-money{padding:12px 14px}.shipment-money>h3{margin-bottom:8px;font-size:1.06rem;gap:8px}
.shipment-pay-box{margin-top:10px;padding:10px 12px}.shipment-pay-box h4{margin:0 0 2px;font-size:1rem}
.shipment-pay-box p,.shipment-pay-box ul,.shipment-note{margin:0 0 6px;font-size:.9rem;line-height:1.4}.shipment-pay-box h5{margin:8px 0 2px}
.compact-record-form .shipment-note{margin:-2px 0 0}
.compact-record-form .grid small{font-size:.88rem;line-height:1.35;font-weight:500}
.compact-record-form :is(.shipment-card,.shipment-money) textarea{min-height:40px;height:40px}
.compact-record-form .shipment-money .actions{margin-top:8px}
html body .shipment-money .shipment-pay-box .actions button,html body .shipment-money .nihao-file-upload,html body .shipment-customer-find button{padding:7px 16px;min-height:36px;font-size:.94rem}
.shipment-money .nihao-file-row{margin-top:8px;padding:8px 10px;gap:6px 10px;font-size:.9rem}.shipment-money .nihao-file-row .detached-form{gap:6px 10px}
.shipment-money-nh>.grid>:only-child{grid-column:1/-1}
.shipment-card .arrival-estimate>:is(span,small){display:block}.shipment-card .arrival-estimate>span{line-height:1.5}
.compact-record-form>form>p.muted{margin:10px 0 0;font-size:.9rem}
.shipment-save-bar{margin-top:8px;padding-top:8px;padding-bottom:8px}
html body .actions.shipment-save-bar>*{min-height:40px;padding-top:7px;padding-bottom:7px}
/* Light labels and boxes, like the approved mockup. */
.compact-record-form .shipment-card label:not(.k-status-red),.compact-record-form .shipment-money .grid label,.shipment-box-field>span,.shipment-card .arrival-estimate-label{font-size:.9rem;font-weight:500;color:#374151}
.compact-record-form .grid label input,.compact-record-form .grid label select,.compact-record-form .grid label textarea{padding:6px 10px;margin-top:3px;font-size:1rem;font-weight:500;color:#1f2937}
.compact-record-form .grid label.k-status-red{font-size:.9rem}.compact-record-form .grid label select{padding-right:32px}
html body .admin-content section.compact-record-form .shipment-card :is(input,select,textarea){background-color:#fafbfe}
.shipment-box-field{min-width:0}.shipment-box-field>span{display:block}
.shipment-box-field>output,.shipment-card .arrival-estimate output{display:block;margin-top:3px;padding:6px 10px;min-height:36px;border:1px solid #d7deee;border-radius:12px;background:#fafbfe;font-size:1rem;font-weight:500;color:#1f2937;overflow-wrap:anywhere}
.shipment-card .arrival-estimate{display:block;padding:0;border:0;background:none}.shipment-card .arrival-estimate[hidden]{display:none}
.shipment-customer-find>summary{position:absolute;top:16px;right:18px;cursor:pointer;list-style:none;font-weight:600;font-size:1rem;color:#0753ad;text-decoration:underline;text-underline-offset:3px}
.shipment-customer-find>summary::-webkit-details-marker{display:none}
.shipment-customer-find .detached-form{display:flex;align-items:end;gap:16px;flex-wrap:wrap}
.shipment-customer-find .detached-form label{flex:1;min-width:min(100%,220px)}
.shipment-money-row{display:grid;grid-template-columns:minmax(0,1fr);gap:14px;align-items:start}
@media(min-width:900px){.shipment-money-row{grid-template-columns:repeat(2,minmax(0,1fr))}
.shipment-money{container-type:inline-size}}
/* Two boxes per row in each money column, never four; one per row when the column is narrow. */
@container(max-width:400px){.compact-record-form .shipment-money .grid{grid-template-columns:minmax(0,1fr)}}
/* Half-width column: list each received payment like on a phone instead of a cut-off table. */
.shipment-payments-received{container-type:inline-size}
@container(max-width:620px){.shipment-payments-received .table table{min-width:0!important}.shipment-payments-received thead{display:none}
.shipment-payments-received tr{display:grid;grid-template-columns:auto minmax(0,1fr);gap:2px 12px;padding:10px 0;border-bottom:1px solid #d5e4ed}
.shipment-payments-received td{display:contents}.shipment-payments-received td::before{content:attr(data-label);font-size:.88rem;color:#374151;align-self:center}}
/* Cancel and Save shipment stay pinned at the bottom of the screen. */
.shipment-save-bar{position:sticky;bottom:0;z-index:5;justify-content:flex-end;margin:14px -18px -18px;padding:12px 18px;background:#fff;border-top:1px solid #d5e4ed;border-radius:0 0 12px 12px}
html body .actions.shipment-save-bar>a:not(.button){background:#fff;color:#1d4ed8;border:1px solid #c7d2ee;box-shadow:none}
html body .actions.shipment-save-bar>button{background:#2e7d32;box-shadow:none}
html body .shipment-money-nh .shipment-pay-box .nihao-file-upload{background:#fff;color:#1d4ed8;border:1px solid #c7d2ee;box-shadow:none}
html:has(.shipment-save-bar){scroll-padding-bottom:90px}
@media(max-width:760px){.shipment-save-bar{flex-wrap:nowrap;align-items:center}html body .shipment-save-bar>*{flex:1;width:auto;padding-left:12px;padding-right:12px;white-space:nowrap}}
@media(max-width:520px){.shipment-card{padding:14px}.shipment-card-part{padding:12px}.shipment-customer-find>summary{top:14px;right:14px}.shipment-save-bar{margin:14px -14px -14px;padding:10px 14px}}
</style>`;
