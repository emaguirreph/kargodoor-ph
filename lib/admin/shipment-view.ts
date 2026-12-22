// The read-only shipment page (Em's mockup, 2026-12-22): next-step bar, tabs,
// then the shipment and money cards. Editing stays on Edit shipment.
import { esc, pesos } from "./ui";

export type NextStepInput = {
  status: string;
  archived: boolean;
  receivedInChina: boolean;
  measured: boolean;
  deliveredDate: boolean;
  /** Centavos the customer still owes; null when there is no charge yet. */
  customerBalance: number | null;
  niHaoPaid: boolean;
  /** A delivery charge was billed, but the rider's payment is not recorded yet. */
  riderUnpaid: boolean;
};

/** What to do next on a shipment, worked out from what is already saved. */
export function shipmentNextStep(input: NextStepInput): { text: string; done: boolean } {
  const step = (text: string, done = false) => ({ text, done });
  const { status } = input;
  if (input.archived) return step("This shipment is archived. Nothing more to do.", true);
  if (status === "Cancelled") return step("This shipment is cancelled. Nothing more to do.", true);

  const measureNext = input.measured ? "" : " Waiting for the Malabon measurement, then record the verified CBM and weight.";
  if (["China Warehouse", "Received at Warehouse"].includes(status))
    return step(input.receivedInChina
      ? `Cargo is at the China warehouse.${measureNext || " Change the status when it leaves for the port."}`
      : "Cargo is at the China warehouse. Enter the CH warehouse received date.");
  if (status === "China Port")
    return step(`Cargo is at the China port. Change the status when it leaves for Manila.${measureNext}`);
  if (["Sea Transit", "Air Transit", "In Transit"].includes(status))
    return step(`Cargo is on the way to Manila. Change the status when it arrives.${measureNext}`);
  if (["Manila Port", "Arrived in Philippines", "Gatepass"].includes(status))
    return step(`Cargo is in Manila. Change the status when it reaches the Malabon warehouse.${measureNext}`);

  if (["Malabon Warehouse", "Ready for Release", "Delivered"].includes(status)) {
    const delivered = status === "Delivered";
    const where = delivered ? "Cargo is delivered." : "Cargo is at the Malabon warehouse.";
    // Once it is delivered and paid, a missing measurement no longer matters.
    if (!input.measured && !(delivered && input.customerBalance === 0)) return step(`${where} Record the verified CBM and weight.`);
    if (input.customerBalance === null) return step(`${where} Enter the KargoDoor charge.`);
    if (input.customerBalance > 0) return step(`${where} Collect ${pesos(input.customerBalance)} from the customer.`);
    if (!input.niHaoPaid) return step(`${where} The customer has paid. Pay Ni Hao, then record it.`);
    if (!delivered) return step(`${where} Everything is paid. Deliver it, then set the status to Delivered.`);
    if (!input.deliveredDate) return step(`${where} Enter the delivered date.`);
    if (input.riderUnpaid) return step(`${where} Record the delivery paid to the rider.`);
    return step("Delivered, and everything is paid. Nothing more to do.", true);
  }
  return step("Waiting for the supplier's cargo to reach the China warehouse. Then enter the CH warehouse received date.");
}

export type ShipmentTab = { key: string; label: string; body: string };

/** Tabs without a script: hidden radio buttons, so arrow keys work and all content stays on the page. */
export function shipmentTabs(tabs: ShipmentTab[]) {
  return `<div class="sv-tabs">
    ${tabs.map(({ key, label }, index) => `<input type="radio" name="shipment-tab" id="tab-${key}"${index === 0 ? " checked" : ""}><label for="tab-${key}">${esc(label)}</label>`).join("")}
    ${tabs.map(({ key, body }) => `<div class="sv-panel" data-tab="${key}">${body}</div>`).join("")}
  </div>`;
}

/** One label and value line in a money card. `value` is HTML. */
export const moneyRow = (label: string, value: string, total = false) =>
  `<div class="sv-row"><span>${esc(label)}</span><span${total ? ' class="sv-total"' : ""}>${value}</span></div>`;

const shownTab = ["overview", "money", "notifications", "activity"]
  .map((key) => `#tab-${key}:checked~[data-tab=${key}]`).join(",");

export const shipmentViewCss = `<style>
.shipment-view{color:#1b2a4a;font-size:.95rem}
.sv-top{display:flex;flex-wrap:wrap;gap:8px 16px;align-items:center;justify-content:space-between;margin-bottom:12px}
.sv-top p{margin:0}
.sv-account{padding:6px 12px;border-radius:8px;background:#e8f5e9;color:#1b5e20;font-weight:700;font-size:.9rem}
.sv-next{display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between;margin-bottom:12px;padding:12px 16px;border:1px solid #f5c26b;border-radius:12px;background:#fff7e6}
.sv-next p{flex:1;min-width:min(100%,260px);margin:0}.sv-next b{color:#8a4b00}
.sv-next.is-done{border-color:#a9d8b4;background:#effaf1}.sv-next.is-done b{color:#1b5e20}
html body .shipment-view .sv-btn{display:inline-flex;align-items:center;justify-content:center;min-height:42px;padding:8px 16px;border:1px solid #c7d2ee;border-radius:10px;background:#fff;color:#1d4ed8;font-weight:700;font-size:.9rem;text-decoration:none}
html body .shipment-view .sv-btn:hover{background:#eef3ff}
html body .shipment-view .sv-btn-main{border-color:#1d4ed8;background:#1d4ed8;color:#fff}html body .shipment-view .sv-btn-main:hover{background:#173fb0}
.sv-tabs{display:flex;flex-wrap:wrap;align-items:flex-end}
.sv-tabs>input{position:absolute;opacity:0;width:1px;height:1px;margin:0;pointer-events:none}
.sv-tabs>label{padding:10px 16px;border-bottom:3px solid #dfe5f2;color:#56627d;font-size:.95rem;font-weight:600;cursor:pointer}
.sv-tabs>label:hover{color:#1d4ed8}
.sv-tabs>input:checked+label{border-color:#1d4ed8;color:#1d4ed8;font-weight:700}
.sv-tabs>input:focus-visible+label{outline:3px solid #55a430;outline-offset:-3px;border-radius:6px}
.sv-panel{display:none;flex:0 0 100%;min-width:0;margin-top:-3px;padding-top:14px;border-top:3px solid #dfe5f2}
.sv-tabs>label{position:relative;z-index:1}
${shownTab}{display:block}
.sv-grid{display:grid;grid-template-columns:minmax(0,1fr);gap:14px;align-items:start}
@media(min-width:900px){.sv-grid{grid-template-columns:minmax(0,1.2fr) minmax(0,1fr)}.sv-grid-even{grid-template-columns:repeat(2,minmax(0,1fr))}}
html body .shipment-view section{margin:0;padding:16px 18px;border:1px solid #e2e7f2;border-radius:14px;background:#fff}
html body .shipment-view section h2{margin:0 0 10px;font-size:1.1rem}
.sv-list{display:grid;grid-template-columns:minmax(0,auto) minmax(0,1fr);gap:9px 18px;margin:0}
.sv-list .shipment-detail-item{display:contents}
.sv-list .status-pill{white-space:nowrap}.sv-list dt{color:#56627d;font-weight:500}.sv-list dd{margin:0;overflow-wrap:anywhere}
.sv-row{display:flex;flex-wrap:wrap;gap:4px 12px;align-items:center;justify-content:space-between;padding:9px 0;border-bottom:1px solid #eef1f8}
.sv-stack{display:grid;gap:14px;min-width:0}
.sv-row:last-child,.sv-row:last-of-type{border-bottom:0}.sv-row>span:last-child{margin-left:auto;text-align:right}
.sv-total{font-size:1.2rem;font-weight:700}
.sv-buttons{display:flex;flex-wrap:wrap;gap:10px;margin-top:12px}
.sv-foot{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-top:16px}
html body .shipment-view a.sv-archive{margin-left:auto;padding:10px 0;color:#b42318;font-size:.88rem;font-weight:600;text-decoration:underline}
.sv-messages{border-bottom:1px solid #eef1f8}.sv-messages:last-of-type{border-bottom:0}
.sv-messages>summary{display:flex;gap:12px;align-items:center;justify-content:space-between;padding:12px 0;cursor:pointer;list-style:none;font-weight:600}
.sv-messages>summary::-webkit-details-marker{display:none}
.sv-messages>summary::after{content:"Open";color:#1d4ed8;font-size:.88rem}.sv-messages[open]>summary::after{content:"Close"}
.sv-activity{padding:9px 0;border-bottom:1px solid #eef1f8}.sv-activity p{margin:0}
.sv-messages>div{padding-bottom:16px}.sv-messages>div>p{margin-top:0}
@media(max-width:520px){.sv-list{grid-template-columns:minmax(0,2fr) minmax(0,3fr);gap:9px 12px}.sv-tabs>label{flex:1 1 auto;padding:10px 6px;text-align:center;font-size:.88rem}.sv-next .sv-btn,.sv-buttons .sv-btn,.sv-foot .sv-btn{flex:1 1 100%}html body .shipment-view section{padding:14px}}
</style>`;
