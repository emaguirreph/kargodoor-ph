// Add and Edit quotation on one compact page, in the same numbered cards as Edit shipment (Em, 2026-12-22).
// public/admin-quotation-cargo.js runs the live prices.
import { shipmentMoneyCss } from "./record-form-css";
import { esc } from "./ui";

type Values = Record<string, unknown>;
type Money = (centavos: unknown) => string;

const field = (name: string, label: string, value: unknown, attributes = "", help = "") =>
  `<label>${label}<input name="${name}" value="${esc(value)}" ${attributes}>${help ? `<small>${help}</small>` : ""}</label>`;
const number = (name: string, label: string, value: unknown, attributes = "", help = "") =>
  field(name, label, value, `type="number" min="0" step="any" ${attributes}`, help);
const choices = (name: string, label: string, value: unknown, options: readonly string[]) =>
  `<label>${label}<select name="${name}">${options.map((option) => `<option value="${esc(option)}"${String(value) === option ? " selected" : ""}>${esc(option)}</option>`).join("")}</select></label>`;
const fold = (title: string, body: string) => `<div class="shipment-card"><details class="qe-fold"><summary>${title}</summary>${body}</details></div>`;
const statuses = ["Draft", "Sent", "Approved", "Revised", "Cancelled"];

const css = `${shipmentMoneyCss}<style>
.quotation-edit>form.grid{display:block}.quotation-edit>h2{margin:0 0 10px}.quotation-edit>.notice{margin:0 0 10px}.quotation-edit .qe-note{margin:0}
.quotation-edit .shipment-card,.quotation-edit .shipment-money-row{margin-bottom:10px}
.quotation-edit h4 small{font-size:1rem;font-weight:500;color:#3d3d3a}
.quotation-edit .shipment-pay-box:first-of-type{margin-top:0}
.qe-side{display:grid;gap:10px;align-content:start}.quotation-edit .qe-side .shipment-card{margin:0}
.quotation-edit .qe-calc .grid{grid-template-columns:repeat(5,minmax(0,1fr))}
.qe-line{display:flex;flex-wrap:wrap;gap:6px 22px;align-items:center;margin-top:8px}
.qe-line dl{display:flex;gap:6px 8px;margin:0;font-size:1rem}.qe-line dt{font-weight:500}.qe-line dd{margin:0 14px 0 0;font-weight:700}
.quotation-edit .qe-line label{display:flex;gap:8px;align-items:center;margin:0}
.quotation-edit .grid .qe-line label input{width:auto;min-height:0;margin:0;padding:0}
.quotation-edit .qe-calc .notice{margin:8px 0 0}
.qe-rate,.quotation-edit [data-air-pricing-layout] dl{display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:6px 12px;margin:0}
.quotation-edit [data-air-pricing-layout] dl{display:contents}
.quotation-edit [data-air-pricing-layout]{display:grid;grid-template-columns:repeat(3,auto 1fr);gap:4px 12px}
.qe-rate dt,.quotation-edit [data-air-pricing-layout] dt{font-size:1rem;font-weight:500;color:#3d3d3a}
.qe-rate dd,.quotation-edit [data-air-pricing-layout] dd{margin:0;font-weight:600;font-size:1rem;overflow-wrap:anywhere}
.qe-total,.quotation-edit [data-air-total-card]{display:flex;justify-content:space-between;align-items:center;gap:12px;margin:8px 0 0;padding-top:8px;border-top:1px solid #a9d8b4;font-weight:700;grid-column:1/-1}
.qe-total [data-sea-system],.quotation-edit [data-air-system]{margin:0;font-size:1.25rem;font-weight:700;color:#17643a}
.quotation-edit [data-air-pricing-layout]{grid-template-columns:auto minmax(0,1fr)}
.quotation-edit .shipment-pay-box .notice{margin:8px 0 0;font-size:1rem}
.quotation-edit .qe-price .grid{grid-template-columns:repeat(2,minmax(0,1fr))}
.quotation-edit .qe-profit{display:block;margin:0}.qe-profit div{display:flex;justify-content:space-between;gap:12px;padding:6px 0;border-bottom:1px solid #f6d5d2}.qe-profit div:last-child{border:0}.qe-profit [hidden]{display:none}
.quotation-edit [data-profit-slot]>.grid{grid-template-columns:minmax(0,1fr)}.quotation-edit [data-profit-slot] small{display:block}.quotation-edit [data-profit-slot] h4 small{display:inline}
.qe-profit dt{font-weight:500}.qe-profit dd{margin:0;font-weight:700}
.qe-fold>summary{cursor:pointer;font-weight:700;color:#0753ad}.qe-fold[open]>summary{margin-bottom:8px}
.quotation-edit .grid .qe-fold textarea{width:100%;height:240px;margin:0}
.qe-saved{display:grid;grid-template-columns:auto minmax(0,1fr);gap:4px 14px;margin:0;font-size:1rem}.qe-saved dd{margin:0;overflow-wrap:anywhere}
.quotation-edit .qe-fold p{margin:8px 0 0;font-size:1rem}
.quotation-edit .bulk-lines-card{margin:0 0 10px}
@media(max-width:760px){.quotation-edit .qe-calc .grid,.quotation-edit .qe-price .grid{grid-template-columns:repeat(2,minmax(0,1fr))!important}}
</style>`;

const quotationAndCustomer = (o: { quotation: Values; customer: Values; customerPicker: string; adding?: boolean }) =>
  `<div class="shipment-card"><h3>1. Quotation and customer</h3><div class="grid">
    ${choices("status", "Status", o.quotation.status, statuses)}
    ${field("quotation_date", "Quotation date", o.quotation.quotation_date, 'type="date"')}
    ${field("valid_until", "Valid until", o.quotation.valid_until, 'type="date"')}
    ${o.customerPicker}
    ${o.adding ? field("customer_name", "Customer name *", o.customer.name, "required") : field("customer_name", "Customer name", o.customer.name)}
    ${field("mobile", "Contact number", o.customer.mobile)}
    ${field("email", "Email", o.customer.email, 'type="email"')}
    ${field("company", "Company", o.customer.company)}
    <label>Address<textarea name="address">${esc(o.customer.address)}</textarea></label>
  </div></div>`;
const terms = (notes: unknown) => fold("Terms and Conditions", `<textarea name="notes" aria-label="Terms and Conditions">${esc(notes)}</textarea>`);
const saveBar = (back: string, label = "Save changes") => `<div class="actions shipment-save-bar"><a href="${esc(back)}">Cancel</a><button type="submit">${label}</button></div>`;
const sectionStart = `${css}<section class="compact-record-form quotation-edit">`;
const formStart = (o: { quotation: Values; csrf: string }) =>
  `${sectionStart}<form method="post" class="grid"><input type="hidden" name="csrf" value="${esc(o.csrf)}"><input type="hidden" name="action" value="update"><input type="hidden" name="quotation_id" value="${esc(o.quotation.id)}">`;

/** Bulk quotations: the package lines and prices are fixed, everything else can change. */
export function bulkQuotationEditForm(o: { quotation: Values; customer: Values; cargo: Values; csrf: string; back: string; warehouses: readonly string[]; packageTable: string }) {
  const warehouse = String(o.cargo.originWarehouse || "");
  return `${formStart(o)}<input type="hidden" name="customer_id" value="${esc(o.quotation.customer_id)}">
    <p class="notice" style="margin:0 0 10px"><strong>Bulk quotation.</strong> The package lines and their prices are fixed here. To change a line, make a new bulk quotation. You can still change the status, dates, customer, supplier, warehouse and terms.</p>
    ${quotationAndCustomer({ ...o, customerPicker: "" })}
    <div class="shipment-card"><h3>2. Cargo</h3><div class="grid">
      ${field("description", "Customer cargo description", o.cargo.description)}
      ${choices("origin_warehouse", "KargoDoor Warehouse", warehouse, [...new Set([...o.warehouses, warehouse].filter(Boolean))])}
      ${field("supplier_name", "Supplier Name", o.cargo.supplierName)}
      ${field("origin", "Supplier / Origin Location", o.cargo.origin)}
    </div></div>
    ${o.packageTable}${terms(o.quotation.notes)}${saveBar(o.back)}</form></section>`;
}

type FormValues = {
  quotation: Values; customer: Values; cargo: Values; csrf: string; back: string; staff: boolean;
  customerPicker: string; items: string[]; warehouses: readonly string[]; seaCategories: unknown; airItems: unknown;
};
type SavedPrice = {
  pricing: Values; cbmRate?: unknown; densityRate?: unknown; extras: { discount: string; fee: string; feeLabel: string };
};

/** Cards 2 to 4, the same on Add and Edit; `end` is what closes the right-hand column. */
function cargoAndMoney(o: FormValues & SavedPrice & { adding?: boolean }, end: string) {
  const { quotation: q, cargo, pricing } = o;
  const rate = (label: string, key: string, value: unknown) => `<div><dt>${label}</dt><dd data-sea-${key}>${esc(value ?? "—")}</dd></div>`;
  const amount = (centavos: unknown) => centavos === null || centavos === undefined ? "" : (Number(centavos) / 100).toFixed(2);
  const freightTypes = ["Sea Freight", "Air Freight", "Full Container"];
  const changePrice = o.staff ? "" : `<div class="shipment-pay-box qe-price"><h4>Change the price <small>Optional</small></h4><div class="grid">
      ${number("override_amount", "Override amount", amount(q.override_amount), "", "Only to replace the calculated rate.")}
      ${field("override_reason", "Override reason", q.override_reason, "", "Required when you override.")}
      ${field("discount_percent", "Special discount (%)", o.extras.discount, 'type="text" inputmode="decimal" maxlength="6" placeholder="0"', "Off the base fee, not the ₱30 transfer fee. Must keep at least 10% gross margin.")}
      ${field("additional_fee", "Additional fee (PHP)", o.extras.fee, 'type="text" inputmode="decimal" maxlength="30" placeholder="0"', "Added on top, e.g. Ni Hao's large-shipment fee.")}
      ${field("additional_fee_label", "Additional fee label", o.extras.feeLabel, 'maxlength="80" placeholder="e.g. Large shipment fee"')}
    </div><p>The discount and the fee carry to the shipment and invoice when the quotation is approved.</p>
    <input type="hidden" data-existing-nihao-cost value="${esc(amount(q.backend_cost))}"><input type="hidden" data-existing-nihao-source value="${esc(q.backend_cost_source)}"></div>`;

  return `<div class="shipment-card" data-cargo-details data-sea-categories="${esc(JSON.stringify(o.seaCategories))}" data-air-items="${esc(JSON.stringify(o.airItems))}"><h3>2. Cargo</h3>
      <div class="grid">
        ${choices("freight_type", "Freight Type", q.freight_type, freightTypes)}
        ${choices("origin_warehouse", "KargoDoor Warehouse", cargo.originWarehouse, o.warehouses)}
        ${field("supplier_name", "Supplier Name", cargo.supplierName)}
        ${field("description", "Customer cargo description", cargo.description)}
        ${choices("item", "Item / Commodity", cargo.item, o.items)}
        <label>Category<input data-category-output value="${esc(cargo.category)}" readonly></label>
        ${field("package_quantity", "Quantity of Packages *", cargo.packageQuantity ?? 1, 'data-quotation-quantity type="number" min="1" step="1" required', "Used for quotation pricing.")}
        ${number("weight", "Declared Weight (kg)", cargo.weight, o.adding ? "required" : "")}
        ${number("cbm", "Declared CBM", cargo.cbm, "data-cbm-output required", "Editable — use the supplier's declared package CBM.")}
        ${field("origin", "Supplier / Origin Location", cargo.origin)}
        <label data-units-field>Units<input name="units" type="number" min="0" step="1" value="${esc(cargo.units)}"><small>Applicable to Mobile Phones / Computers / Tablets.</small></label>
      </div>
      <div class="shipment-card-part cbm-converter qe-calc" data-cbm-converter data-container-size="${esc(cargo.containerSize)}" data-container-quantity="${esc(cargo.containerQuantity)}"><h4>CBM calculator <small>Optional: L × W × H × quantity. It does not change the Declared CBM.</small></h4>
        <div class="grid">
          ${number("length", "Length (L)", cargo.length, "data-converter-length")}
          ${number("width", "Width (W)", cargo.width, "data-converter-width")}
          ${number("height", "Height (H)", cargo.height, "data-converter-height")}
          <label>Measurement<select name="measurement_unit" data-converter-unit>${["cm", "mm", "m"].map((unit) => `<option value="${unit}"${String(cargo.measurementUnit || "cm") === unit ? " selected" : ""}>${unit}</option>`).join("")}</select></label>
          ${field("calculator_quantity", "Calculator Quantity", cargo.calculatorQuantity ?? cargo.packageQuantity ?? 1, 'data-converter-quantity type="number" min="1" step="1"')}
        </div>
        <div class="qe-line"><dl><dt>Single CBM</dt><dd data-converter-single>—</dd><dt>Total CBM</dt><dd data-converter-total>—</dd></dl><label class="checkbox"><input name="show_package_dimensions" type="checkbox" value="1"${cargo.showPackageDimensions ? " checked" : ""}> Show package measurements and converted CBM on the customer quotation.</label></div>
        <p class="notice" data-converter-quantity-warning hidden></p>
      </div>
    </div>
    <div class="shipment-money-row">
      <div class="shipment-money shipment-money-kd"><h3>3. <span class="shipment-money-tag">Money in</span> KargoDoor · customer pays us</h3>
        <div class="shipment-pay-box" data-sea-pricing><h4>Sea Freight pricing</h4><dl class="qe-rate">
          ${rate("Category", "category", cargo.category)}
          ${rate("Quantity of Packages", "package-quantity", pricing.packageQuantity)}
          ${rate("Package Tier", "tier", pricing.packageTier)}
          ${rate("CBM Price", "cbm-rate", o.cbmRate)}
          ${rate("Fixed / Base Charge", "base", pricing.base)}
          ${rate("Actual Density (kg/CBM)", "density", pricing.density)}
          ${rate("Density Rate / kg", "density-rate", o.densityRate)}
          ${rate("Density-Based Charge", "density-charge", pricing.densityCharge)}
          ${rate("Density Rule Applies?", "density-applies", pricing.densityApplies === undefined ? "—" : pricing.densityApplies ? "YES" : "NO")}
          ${rate("Pricing Method", "pricing-method", pricing.pricingMethod)}
        </dl><div class="qe-total"><span>Total Unit Amount</span><span data-sea-system>${esc(pricing.final ?? "—")}</span></div></div>
        <div class="shipment-pay-box" data-air-pricing><h4>Air Freight pricing</h4></div>
        ${changePrice}
      </div>
      <div class="qe-side">
        <div class="shipment-money shipment-money-nh"><h3>4. <span class="shipment-money-tag">Money out</span> Ni Hao · we pay Ni Hao</h3><div data-profit-slot></div></div>
        ${terms(q.notes)}
        ${end}
      </div>
    </div>`;
}

export function quotationEditForm(o: FormValues & SavedPrice & { pesos: Money }) {
  const { quotation: q, pricing } = o;
  const savedPricing = fold("Saved pricing details", `<dl class="qe-saved"><dt>Final amount</dt><dd>${o.pesos(q.final_amount)}</dd><dt>Calculated amount</dt><dd>${o.pesos(q.calculated_amount)}</dd><dt>Override amount</dt><dd>${q.override_amount === null ? "—" : o.pesos(q.override_amount)}</dd><dt>Override reason</dt><dd>${esc(q.override_reason || "—")}</dd><dt>Snapshot</dt><dd>${esc(JSON.stringify(pricing))}</dd></dl><p class="muted">Loaded from the saved quotation. These saved prices stay the same unless you change something that affects the price; then it recalculates. An override stays editable until you clear it.</p>`);
  return `${formStart(o)}<input type="hidden" data-pricing-date value="${esc(q.created_at)}">
    ${quotationAndCustomer(o)}
    ${cargoAndMoney(o, savedPricing)}
    ${saveBar(o.back)}</form><script src="/admin-quotation-cargo.js" defer></script></section>`;
}

/** Add quotation and FCL Quotation. The script turns it into a container quotation when the address has fcl=1. */
export function quotationAddForm(o: FormValues & { notice: string; leadId?: string }) {
  const blank = { ...o, adding: true, pricing: {}, extras: { discount: "", fee: "", feeLabel: "" } };
  return `${sectionStart}<h2>Create quotation</h2>${o.notice ? `<p class="notice">${esc(o.notice)}</p>` : ""}
    <form method="post" class="grid"><input type="hidden" name="csrf" value="${esc(o.csrf)}"><input type="hidden" name="action" value="save">${o.leadId ? `<input type="hidden" name="lead_id" value="${esc(o.leadId)}">` : ""}
    ${quotationAndCustomer(blank)}
    ${cargoAndMoney(blank, `<p class="muted qe-note"><strong>Internal calculation, admin use only.</strong> The saved quotation keeps its prices. The customer never sees internal rates, density rules, costs, margins, formulas or the override reason.</p>`)}
    ${saveBar(o.back, "Save Draft")}</form><script src="/admin-quotation-cargo.js" defer></script></section>`;
}
