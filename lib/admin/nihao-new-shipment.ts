import type { D1Database } from "@cloudflare/workers-types";
import type { NiHaoDetails } from "./nihao-details";
import { kdoorCode, niHaoStatus, readLinkShipments, savedNumbers, type NiHaoRow } from "./nihao-upload";
import { esc, hidden } from "./ui";
import type { RecordData } from "./validation";

/**
 * "+ Create shipment" on the Ni Hao upload (Em, 2026-12-23): opens the normal Add
 * shipment page filled in from the Ni Hao order. The order travels in the address,
 * nothing is saved until Save shipment. Ni Hao's portal has sea cargo only, and its
 * size is the verified one (Em: "whatever on Nihao is Verified").
 */
const fields = ["tracking", "label", "courier", "weight", "cbm", "description", "received", "status", "packages", "dimensions"] as const;
type Order = Record<(typeof fields)[number], string>;
const param = (name: string) => `nh_${name}`;

export const newShipmentUrl = (row: NiHaoRow) =>
  `/admin/shipments?${new URLSearchParams([["new", "1"], ...fields.filter((name) => row[name]).map((name) => [param(name), row[name]])])}`;

/** "0.0176800001" is 0.01768. Null when missing or zero. */
const measure = (value: string, decimals: number) => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Number(number.toFixed(decimals)) || null : null;
};
const isoDate = (value: string) => {
  const day = value.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && new Date(`${day}T00:00:00Z`).toJSON()?.slice(0, 10) === day ? day : null;
};

/** The Add shipment page's starting values from a Ni Hao order, or null when it was opened the normal way. */
export async function readNiHaoPrefill(db: D1Database, params: URLSearchParams) {
  const order = Object.fromEntries(fields.map((name) => [name, (params.get(param(name)) ?? "").trim().slice(0, 200)])) as Order;
  if (!/^[A-Za-z0-9][A-Za-z0-9-]{3,39}$/.test(order.tracking)) return null;
  const code = kdoorCode(order.label);
  const customer = code
    ? await db.prepare("SELECT id FROM customers WHERE customer_code = ? AND archived_at IS NULL").bind(code).first<{ id: string }>()
    : null;
  const holder = (await readLinkShipments(db)).find((shipment) => savedNumbers(shipment.saved).some((number) => number.toUpperCase() === order.tracking.toUpperCase()));
  const [cbm, weight] = [measure(order.cbm, 6), measure(order.weight, 3)];
  const record: RecordData = {
    customer_id: params.get("customer_id") || customer?.id || null,
    service_type: "Sea Freight", status: niHaoStatus(order.status, "Sea Freight") ?? "Awaiting Supplier Dispatch",
    warehouse_received_date: isoDate(order.received), supplier_waybill_number: order.courier.slice(0, 120) || null, cargo_description: order.description || null,
    cbm, weight_kg: weight, verified_cbm: cbm, verified_weight_kg: weight,
    package_quantity: /^[1-9]\d{0,4}$/.test(order.packages) ? Number(order.packages) : null, gross_dimensions: order.dimensions.slice(0, 120) || null,
  };
  const missing = code && !customer
    ? ` <strong>${esc(code)} is not in Customers.</strong> <a href="/admin/customers?new=1" target="_blank" rel="noopener">Add the customer</a>, then reload this page.`
    : code ? "" : " The box label has no full KDOOR code, so choose the customer.";
  const notice = holder
    ? `<p class="notice" role="alert"><strong>Ni Hao order ${esc(order.tracking)} is already on <a href="/admin/shipments?id=${esc(encodeURIComponent(holder.id))}">${esc(holder.tracking_number ?? "another shipment")}</a>.</strong> Saving this page would add it a second time.</p>`
    : `<p class="notice" role="status"><strong>Filled in from Ni Hao order ${esc(order.tracking)}. Nothing is saved yet.</strong> Choose the origin warehouse and the Item / Commodity, check the rest, then press Save shipment.${missing}</p>`;
  return {
    record, notice,
    details: { nihao_no: null, nihao_doc_no: null, nihao_date: null, nihao_tracking: order.tracking, file_name: null, file_size: null, file_uploaded_at: null } as NiHaoDetails,
    /** Keeps the order when the customer search reloads the page. */
    hiddenFields: fields.filter((name) => order[name]).map((name) => hidden(param(name), order[name])).join(""),
  };
}
