import { esc, pesos } from "./ui";
import type { RecordData } from "./validation";

/** Compact invoice page, in the same style as the customer page (Em, 2026-12-22). */
export const invoiceViewCss = `<style>
.invoice-page{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;align-items:stretch}
.invoice-page>*{grid-column:1/-1;margin:0!important}
.invoice-page>section{padding:14px 18px;border-top:5px solid #1356c9;background:#f1f6ff;animation:none}
.invoice-page>.invoice-issue:has(+.invoice-pay),.invoice-page>.invoice-issue+.invoice-pay{grid-column:auto}
.invoice-page>.invoice-issue{border-top-color:#7b4bd1;background:#f6f1ff}
.invoice-page>.invoice-pay,.invoice-page>#payment-history{border-top-color:#55a430;background:#f2faec}
.invoice-page>.invoice-messages{border-top-color:#f08a24;background:#fff7ec}
.invoice-page h2{font-size:1.15rem!important;margin:0}
.invoice-page section>p{margin:6px 0 0}
.invoice-head{display:flex;flex-wrap:wrap;gap:6px 14px;align-items:center;justify-content:space-between}
.invoice-page .invoice-head h2{font-size:1.45rem!important}
.invoice-money,.invoice-facts{display:grid;gap:8px 18px;margin:10px 0 0}
.invoice-money{grid-template-columns:repeat(3,minmax(0,1fr));padding:10px 14px;border:1px solid #d3e0f5;border-radius:12px;background:#fff}
.invoice-facts{display:flex;flex-wrap:wrap;gap:8px 36px}
.invoice-money dt,.invoice-facts dt{font-size:1rem;font-weight:500;color:#3d3d3a}
.invoice-money dd,.invoice-facts dd{margin:0;font-weight:700;overflow-wrap:anywhere}
.invoice-facts dd small{display:block;font-size:1rem;font-weight:400;color:#3d3d3a}
.invoice-money dd{font-size:1.45rem;line-height:1.25;font-variant-numeric:tabular-nums}
.invoice-money .is-due dd{color:#b42318}
.invoice-page .actions{gap:8px;margin:12px 0 0}
.invoice-page .actions>a,.invoice-page .button,.invoice-page button:not(.k-copy-icon):not(.msg-q):not(.proof-upload){display:inline-flex;align-items:center;justify-content:center;min-height:40px;padding:7px 16px;font-size:1rem}
.invoice-details>.actions>:not(.invoice-pdf){background:#fff!important;color:var(--k-blue);border:1px solid #c5d3ea;box-shadow:none}
.invoice-details>.actions>.invoice-danger{color:#b42318}
.invoice-page form>.grid{gap:10px 14px;margin-top:10px}
.invoice-page form>.grid label{margin:0}
.invoice-page form>.grid input,.invoice-page form>.grid select,.invoice-page form>.grid textarea{margin-top:4px;padding:8px}
.invoice-page form>.grid textarea{min-height:44px;height:44px}
.invoice-page .payment-history{margin-top:10px}
.invoice-page #edit-payment{margin:12px 0 0;padding:12px 16px}
.invoice-page #edit-payment h3{margin:0}
.invoice-page #edit-payment details{margin-top:10px}
.invoice-page .payment-history th,.invoice-page .payment-history td{padding-top:8px;padding-bottom:8px}
.invoice-page .msg-q{padding:8px 12px;font-size:1rem}
.invoice-page .msg-pane{padding:12px}
.invoice-page .msg-pane textarea{font-size:1rem;line-height:1.4}
/* Browsers without field-sizing would squeeze the box to two lines, so they keep the tall default. */
@supports (field-sizing:content){.invoice-page .msg-pane textarea{min-height:0!important;field-sizing:content}}
@media(max-width:900px){.invoice-page>.invoice-issue:has(+.invoice-pay),.invoice-page>.invoice-issue+.invoice-pay{grid-column:1/-1}}
@media(max-width:620px){.invoice-page>section{padding:12px 14px}.invoice-facts{display:grid;gap:8px 14px;grid-template-columns:repeat(2,minmax(0,1fr))}.invoice-money{gap:8px;padding:10px}.invoice-money dd{font-size:1.1rem}
.invoice-details>.actions{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}.invoice-details>.actions>*{width:100%;padding:7px 8px!important;text-align:center;line-height:1.2}}
</style>`;

export const statusTones: Record<string, string> = { Paid: "green", Partial: "amber", Unpaid: "red" };

/** Everything about the invoice in one card: who, how much, the charges, the dates and the buttons. */
export function invoiceDetailsCard(o: { invoice: RecordData; grand: number; paid: number; canVoid: boolean; canArchive: boolean }) {
  const { invoice } = o;
  const id = esc(invoice.id);
  const status = String(invoice.status);
  const balance = o.grand - o.paid;
  const due = balance > 0 && (status === "Unpaid" || status === "Partial");
  const fact = (label: string, value: string) => `<div><dt>${esc(label)}</dt><dd>${value}</dd></div>`;
  const discount = Number(invoice.discount_amount ?? 0);
  const charges = discount > 0
    ? fact("KargoDoor charge before discount", esc(pesos(Number(invoice.subtotal) + discount)))
      + fact(String(invoice.discount_reason || "Special discount"), `<span style="color:#1d6b3a">− ${esc(pesos(discount))}</span>`)
      + fact("KargoDoor charge after discount", esc(pesos(invoice.subtotal)))
    : fact("KargoDoor charge", esc(pesos(invoice.subtotal)));

  return `<section class="invoice-details">
    <div class="invoice-head"><h2>${esc(invoice.full_name)}</h2><span class="k-pill" data-k="${statusTones[status] ?? "grey"}">${esc(status)}${invoice.archived_at ? " · Archived" : ""}</span></div>
    <dl class="invoice-money">
      ${fact("Invoice total", esc(pesos(o.grand)))}
      ${fact("Amount paid", esc(pesos(o.paid)))}
      <div${due ? ' class="is-due"' : ""}><dt>Balance</dt><dd>${esc(pesos(balance))}</dd></div>
    </dl>
    <dl class="invoice-facts">
      ${fact("Customer", `<a href="/admin/customers?id=${esc(invoice.customer_id)}">${esc(invoice.customer_code)}</a>`)}
      ${fact("Shipment", `<a href="/admin/shipments?id=${esc(invoice.shipment_id)}">${esc(invoice.tracking_number)}</a><small>${esc(invoice.service_type)} · ${esc(invoice.china_warehouse)}</small>`)}
      ${charges}
      ${fact("Delivery charge", esc(pesos(invoice.delivery_charge)))}
      ${fact(String(invoice.other_charge_label || "Other charge"), esc(pesos(invoice.other_charge)))}
      ${fact("Issued", esc(invoice.issued_at) || "Draft")}
      ${fact("Due", esc(invoice.due_at) || "—")}
    </dl>
    <div class="actions">
      <button type="button" data-admin-page-back>← Back</button>
      <a class="button invoice-pdf" href="/admin/invoices/export?id=${id}">Download PDF</a>
      <a class="button" href="/admin/activity?entity_type=invoices&entity_id=${id}">View invoice activity</a>
      ${o.canVoid ? `<a class="button invoice-danger" href="/admin/invoices?id=${id}&void=1">Void invoice</a>` : ""}
      ${o.canArchive ? `<a class="button invoice-danger" href="/admin/invoices?id=${id}&archive=1">Archive invoice</a>` : ""}
    </div>
    <p class="muted">Payment must be settled and verified before KargoDoor can release the package or cargo. Thank you for doing business with KargoDoor PH. Contact: +63 919 932 3077 / +63 908 889 0664 · support@kargodoorph.com · kargodoorph.com</p>
  </section>`;
}

/** The message that fits the invoice now, opened first. */
export const invoiceMessageFor = (status: unknown) =>
  status === "Paid" ? "payment-received" : status === "Partial" ? "partial-payment" : "invoice-issued";
