import type { D1Database } from "@cloudflare/workers-types";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { ZodError } from "zod";
import {
  AdminError, adminOriginAllowed, authenticate, canMutateAdmin, checkCsrf, csrfToken, isRestrictedStaff, type AdminEnv,
} from "./security";
import { stageRank } from "../notices/status-messages";
import { autoDraftInvoice } from "./billing";
import { notificationKeyFor } from "./customer-messages";
import { cargoItemSql } from "./shipment-cargo";
import { saveRecord } from "./data";
import { estimateNiHaoCost, resolveNiHaoCost } from "./nihao-estimate";
import { saveNiHaoDetails } from "./nihao-details";
import { itemCategories } from "./quotation-pricing";
import { manualShipmentRate, resolveManualShipmentCharge } from "./shipment-verified-pricing";
import { esc, hidden, page, pesos } from "./ui";
import { parseForm, seaCargoItems, warehouses, type RecordData } from "./validation";

/**
 * Upload Ni Hao's "All Orders" export (Em, 2026-12-22): links each Ni Hao
 * tracking number to a KargoDoor shipment and moves the shipment to Ni Hao's
 * status. Three steps: preview, a list of every change to confirm, then the
 * list of what was saved. A status only moves forward. Sizes, dates and prices
 * are never changed here.
 *
 * An order with no shipment yet can be added as a new one from the same list
 * (Em, 2026-12-23). Ni Hao's portal has sea cargo only, so new shipments are
 * Sea Freight and Air Freight shipments are never offered as a match.
 *
 * Matching order: the Ni Hao tracking number already saved on a shipment, then
 * the KDOOR code in the Box Label. The customer name is never used.
 */
export const niHaoUploadPath = "/admin/nihao-upload";
export const niHaoCsvMaxBytes = 2 * 1024 * 1024;
const maxRows = 2000;
const maxSaved = 80; // same limit as the box on Edit shipment
const trackingPattern = /^[A-Za-z0-9][A-Za-z0-9-]{3,39}$/;
const title = "Upload Ni Hao export";

export type NiHaoRow = {
  line: number; tracking: string; label: string; courier: string; weight: string; cbm: string;
  description: string; received: string; status: string;
};
export type LinkShipment = {
  id: string; tracking_number: string | null; customer_code: string; item: string | null; service_type: string; status: string;
  cbm: number | null; weight: number | null; courier: string | null; archived: boolean; saved: string;
};
type Linked = { row: NiHaoRow; shipment: LinkShipment };
type Needs = { row: NiHaoRow; reason: string; options: LinkShipment[]; courierMatch: LinkShipment | null };
export type NiHaoPlan = {
  save: Linked[]; linked: Linked[]; needs: Needs[];
  conflicts: { row: NiHaoRow; reason: string; shipments: LinkShipment[] }[];
};

/** Reads CSV text: quoted fields, doubled quotes, commas and line breaks inside quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const source = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (quoted) {
      if (char !== '"') field += char;
      else if (source[i + 1] === '"') { field += '"'; i++; }
      else quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === ",") { row.push(field); field = ""; }
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && source[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += char;
  }
  if (quoted) throw new AdminError("The file looks cut off. Export it from Ni Hao again.");
  if (field || row.length) rows.push([...row, field]);
  return rows.filter((cells) => cells.some((cell) => cell.trim()));
}

export function readNiHaoExport(text: string): NiHaoRow[] {
  const [head, ...body] = parseCsv(text);
  const columns = new Map((head ?? []).map((name, index) => [name.trim().toLowerCase(), index]));
  for (const needed of ["Tracking Number", "Box Label"])
    if (!columns.has(needed.toLowerCase()))
      throw new AdminError(`This is not Ni Hao's All Orders export: the "${needed}" column is missing.`);
  if (!body.length) throw new AdminError("The file has no orders in it.");
  if (body.length > maxRows) throw new AdminError(`The file has more than ${maxRows.toLocaleString("en-US")} orders. Filter it in Ni Hao first.`);
  return body.map((cells, index) => {
    const cell = (name: string) => (cells[columns.get(name) ?? -1] ?? "").trim().slice(0, 200);
    return {
      line: index + 2, tracking: cell("tracking number"), label: cell("box label"), courier: cell("courier number"),
      weight: cell("weight (kg)"), cbm: cell("cbm"), description: cell("description"),
      received: cell("china received date"), status: cell("status"),
    };
  });
}

/** "KDOOR0007", "TD KDOOR-0007" and "kdoor 0007" are all KDOOR-0007. A code without exactly 4 digits is not a code. */
export function kdoorCode(label: string): string | null {
  const codes = new Set([...label.toUpperCase().matchAll(/KDOOR[\s-]*(\d+)/g)].map((match) => match[1]));
  if (codes.size !== 1) return null;
  const [digits] = codes;
  return digits.length === 4 ? `KDOOR-${digits}` : null;
}

/** A shipment with several Ni Hao packages keeps all their numbers in the one box, separated by commas. */
export const savedNumbers = (saved: string | null | undefined) => String(saved ?? "").split(/[\s,;/]+/).filter(Boolean);
const key = (tracking: string) => tracking.toUpperCase();
/** 2610040014-1 is package 1 of 2610040014. */
const orderNumber = (tracking: string) => key(tracking).replace(/-\d{1,3}$/, "");

/** Size and weight both more than 2x apart: probably another order of the same customer. */
const sizeFarOff = (row: NiHaoRow, shipment: LinkShipment) => {
  const far = (theirs: unknown, ours: unknown) => {
    const [a, b] = [Number(theirs), Number(ours)];
    return a > 0 && b > 0 && Math.max(a, b) / Math.min(a, b) > 2;
  };
  return far(row.cbm, shipment.cbm) && far(row.weight, shipment.weight);
};

/** Sorts every row into save / already linked / needs a match / conflict. Saves nothing. */
export function planNiHaoUpload(rows: NiHaoRow[], shipments: LinkShipment[]): NiHaoPlan {
  const plan: NiHaoPlan = { save: [], linked: [], needs: [], conflicts: [] };
  const byNumber = new Map<string, LinkShipment[]>();
  const byOrder = new Map<string, LinkShipment[]>();
  const add = (map: Map<string, LinkShipment[]>, name: string, shipment: LinkShipment) => {
    const list = map.get(name) ?? [];
    if (!list.includes(shipment)) map.set(name, [...list, shipment]);
  };
  for (const shipment of shipments) for (const number of savedNumbers(shipment.saved)) {
    add(byNumber, key(number), shipment);
    add(byOrder, orderNumber(number), shipment);
  }
  const open = shipments.filter((shipment) => !shipment.archived && shipment.status !== "Cancelled" && shipment.service_type !== "Air Freight");

  // The same number twice in the file is one order, unless the box labels disagree.
  const unique = new Map<string, NiHaoRow[]>();
  for (const row of rows) unique.set(key(row.tracking), [...(unique.get(key(row.tracking)) ?? []), row]);
  const ordersInFile = new Map<string, number>();
  for (const tracking of unique.keys()) ordersInFile.set(orderNumber(tracking), (ordersInFile.get(orderNumber(tracking)) ?? 0) + 1);

  const unlinked: NiHaoRow[] = [];
  for (const group of unique.values()) {
    const row = group[0];
    if (!trackingPattern.test(row.tracking)) {
      for (const bad of group) plan.conflicts.push({ row: bad, reason: bad.tracking ? "The tracking number is not readable. If the file was opened and saved in Excel, export it from Ni Hao again." : "This row has no Ni Hao tracking number.", shipments: [] });
      continue;
    }
    if (new Set(group.map((item) => kdoorCode(item.label))).size > 1) {
      plan.conflicts.push({ row, reason: `This number is in the file ${group.length} times with different box labels: ${group.map((item) => item.label || "blank").join(", ")}.`, shipments: [] });
      continue;
    }
    let saved = byNumber.get(key(row.tracking)) ?? [];
    // 2610040014 in the file and 2610040014-1 on the shipment (or the other way around): the same order when nothing else shares it.
    if (!saved.length && ordersInFile.get(orderNumber(row.tracking)) === 1) {
      const sameOrder = byOrder.get(orderNumber(row.tracking)) ?? [];
      const isPlain = key(row.tracking) === orderNumber(row.tracking);
      if (sameOrder.length === 1 && savedNumbers(sameOrder[0].saved).some((number) =>
        orderNumber(number) === orderNumber(row.tracking) && (isPlain || key(number) === orderNumber(number)))) saved = sameOrder;
    }
    const code = kdoorCode(row.label);
    if (saved.length > 1)
      plan.conflicts.push({ row, reason: "This Ni Hao number is saved on more than one shipment. Remove it from the wrong one.", shipments: saved });
    else if (saved.length && code && kdoorCode(saved[0].customer_code) !== code)
      plan.conflicts.push({ row, reason: `The number is saved on a ${saved[0].customer_code} shipment, but Ni Hao's box label says ${code}.`, shipments: saved });
    else if (saved.length) plan.linked.push({ row, shipment: saved[0] });
    else unlinked.push(row);
  }

  const rowsPerCode = new Map<string, number>();
  for (const row of unlinked) {
    const code = kdoorCode(row.label);
    if (code) rowsPerCode.set(code, (rowsPerCode.get(code) ?? 0) + 1);
  }
  for (const row of unlinked) {
    const code = kdoorCode(row.label);
    const theirs = code ? open.filter((shipment) => kdoorCode(shipment.customer_code) === code) : [];
    const free = theirs.filter((shipment) => !shipment.saved);
    const single = free.length === 1 && rowsPerCode.get(code!) === 1;
    if (single && !sizeFarOff(row, free[0])) {
      plan.save.push({ row, shipment: free[0] });
      continue;
    }
    const reason = !row.label ? "The box label is blank."
      : !code ? `The box label "${row.label}" has no full KDOOR code (KDOOR and 4 digits).`
        : !theirs.length ? `No open sea shipment for ${code} in the admin.`
          : !free.length ? `Every ${code} shipment already has a Ni Hao number.`
            : single ? `${code} has one shipment without a Ni Hao number, but the size and weight are very different.`
              : free.length > 1 ? `${code} has ${free.length} shipments without a Ni Hao number.`
                : `${rowsPerCode.get(code!)} Ni Hao orders for ${code}, but only 1 shipment without a number.`;
    // A readable code limits the list to that customer. Otherwise: shipments still without a number.
    const pool = theirs.length ? theirs : open.filter((shipment) => !shipment.saved);
    const courierMatch = row.courier ? pool.filter((shipment) => key(shipment.courier ?? "") === key(row.courier)) : [];
    const suggested = courierMatch.length === 1 ? courierMatch[0] : null;
    const rank = (shipment: LinkShipment) => (shipment === suggested ? 0 : shipment.saved ? 2 : 1);
    plan.needs.push({ row, reason, options: [...pool].sort((a, b) => rank(a) - rank(b)), courierMatch: suggested });
  }
  return plan;
}

const niHaoStages: [string, string][] = [
  ["china_warehouse", "China Warehouse"], ["china_port", "China Port"], ["china_custom", "China Port"], ["sea_transit", "Sea Transit"],
  ["manila_port", "Manila Port"], ["gatepass", "Gatepass"], ["malabon_warehouse", "Malabon Warehouse"],
];

/**
 * Ni Hao's status in our words, read the way Ni Hao's own portal reads it: an order can carry
 * several ("received,malabon_warehouse") and the furthest one counts. China Custom comes after
 * China Port and we have no such status, so it stays China Port. Null when there is no match.
 */
export function niHaoStatus(status: string, service: string): string | null {
  const parts = status.split(",").map((part) => part.trim().toLowerCase().replace(/[\s-]+/g, "_")).filter(Boolean);
  if (parts.includes("cancelled")) return null;
  if (parts.includes("received") || parts.includes("delivered")) return "Delivered";
  const furthest = Math.max(...parts.map((part) => niHaoStages.findIndex(([name]) => name === part)), -1);
  const ours = furthest >= 0 ? niHaoStages[furthest][1]
    : parts.includes("ready_for_delivery") || parts.includes("in_transit") ? "Malabon Warehouse" : null;
  return ours === "Sea Transit" && service === "Air Freight" ? "Air Transit" : ours;
}
const rankOf = (status: string, service: string) => stageRank(notificationKeyFor(status, service) ?? "");

export type OrderStatus = { tracking: string; status: string };
export type StatusChange = { shipment: LinkShipment; from: string; to: string; orders: OrderStatus[]; missing: string[] };
export type StatusPlan = { changes: StatusChange[]; held: { shipment: LinkShipment; orders: OrderStatus[]; reason: string }[] };

/** Compares Ni Hao's status with ours. A shipment with several packages follows the one furthest behind. */
export function planStatusChanges(pairs: { row: OrderStatus; shipment: LinkShipment }[]): StatusPlan {
  const plan: StatusPlan = { changes: [], held: [] };
  const groups = new Map<string, { shipment: LinkShipment; orders: OrderStatus[] }>();
  for (const { row, shipment } of pairs) {
    const group = groups.get(shipment.id) ?? { shipment, orders: [] };
    group.orders.push({ tracking: row.tracking, status: row.status });
    groups.set(shipment.id, group);
  }
  for (const { shipment, orders } of groups.values()) {
    if (shipment.archived || shipment.status === "Cancelled") continue;
    const hold = (reason: string) => plan.held.push({ shipment, orders, reason });
    const theirs = orders.map((order) => niHaoStatus(order.status, shipment.service_type));
    if (theirs.some((status) => !status)) { hold("Ni Hao's status has no match in our statuses."); continue; }
    const rank = (status: string) => rankOf(status, shipment.service_type);
    const to = (theirs as string[]).reduce((a, b) => (rank(b) < rank(a) ? b : a));
    if (rank(to) === rank(shipment.status)) continue;
    if (rank(to) < rank(shipment.status)) { hold(`Ours is already further along (${shipment.status}).`); continue; }
    if (!shipment.tracking_number) { hold("The shipment has no KargoDoor tracking number yet. Open it and save it once."); continue; }
    const missing = savedNumbers(shipment.saved).filter((number) => !orders.some(({ tracking }) => key(tracking) === key(number)
      || (orderNumber(tracking) === orderNumber(number) && [tracking, number].some((value) => key(value) === orderNumber(value)))));
    plan.changes.push({ shipment, from: shipment.status, to, orders, missing });
  }
  return plan;
}

export async function readLinkShipments(db: D1Database): Promise<LinkShipment[]> {
  const rows = (await db.prepare(`SELECT s.id, s.tracking_number, c.customer_code, ${cargoItemSql} AS item, s.service_type, s.status,
      COALESCE(s.verified_cbm, s.cbm) AS cbm, COALESCE(s.verified_weight_kg, s.weight_kg) AS weight,
      s.supplier_waybill_number AS courier, s.archived_at, n.nihao_tracking AS saved
    FROM shipments s JOIN customers c ON c.id = s.customer_id
    LEFT JOIN quotations q ON q.id = s.source_quotation_id
    LEFT JOIN shipment_nihao_details n ON n.shipment_id = s.id
    ORDER BY s.created_at DESC, s.id`).all<Omit<LinkShipment, "archived" | "saved"> & { archived_at: string | null; saved: string | null }>()).results;
  return rows.map(({ archived_at, saved, ...row }) => ({ ...row, archived: Boolean(archived_at), saved: (saved ?? "").trim() }));
}

export type SaveResult = { saved: { tracking: string; shipment: LinkShipment }[]; skipped: { tracking: string; reason: string }[] };

/**
 * Checks the chosen links against the shipments as they are now. Each one is
 * "shipmentId|Ni Hao number|what the shipment had at preview". A shipment that already
 * has a number keeps it and gets the new one added after a comma.
 */
function checkLinks(shipments: LinkShipment[], links: string[]) {
  const result: SaveResult = { saved: [], skipped: [] };
  const byId = new Map(shipments.map((shipment) => [shipment.id, shipment]));
  const owner = new Map<string, LinkShipment>();
  for (const shipment of shipments) for (const number of savedNumbers(shipment.saved)) owner.set(key(number), shipment);
  const next = new Map<string, string[]>();
  for (const link of links) {
    const [id, tracking = "", ...rest] = link.split("|");
    if (!trackingPattern.test(tracking)) throw new AdminError("A Ni Hao tracking number in this form is not valid. Upload the file again.");
    const skip = (reason: string) => result.skipped.push({ tracking, reason });
    const shipment = byId.get(id);
    const holder = owner.get(key(tracking));
    if (!shipment || shipment.archived || shipment.status === "Cancelled") skip("The shipment is no longer open.");
    else if (holder) skip(`Already saved on ${holder.tracking_number ?? "another shipment"}.`);
    else if (shipment.saved !== rest.join("|")) skip(`${shipment.tracking_number ?? "The shipment"} was changed after the preview. Upload the file again.`);
    else {
      const numbers = [...(next.get(id) ?? (shipment.saved ? [shipment.saved] : [])), tracking];
      if (numbers.join(", ").length > maxSaved) { skip(`${shipment.tracking_number ?? "The shipment"} has no room for another Ni Hao number.`); continue; }
      next.set(id, numbers);
      owner.set(key(tracking), shipment);
      result.saved.push({ tracking, shipment });
    }
  }
  return { result, next, byId };
}

/** Saves the confirmed links. */
export async function saveNiHaoLinks(db: D1Database, links: string[], userId: string): Promise<SaveResult> {
  const { result, next, byId } = checkLinks(await readLinkShipments(db), links);
  if (!next.size) return result;
  const now = new Date().toISOString();
  await db.batch([...next].flatMap(([id, numbers]) => {
    const before = byId.get(id)!.saved || null;
    const value = numbers.join(", ");
    return [
      db.prepare(`INSERT INTO shipment_nihao_details (shipment_id, nihao_tracking, updated_at) VALUES (?, ?, ?)
        ON CONFLICT(shipment_id) DO UPDATE SET nihao_tracking = excluded.nihao_tracking, updated_at = excluded.updated_at`).bind(id, value, now),
      db.prepare(`INSERT INTO activity_log (id,admin_user_id,action,entity_type,entity_id,old_value,new_value,notes,created_at) VALUES (?,?,?,?,?,?,?,?,?)`)
        .bind(crypto.randomUUID(), userId, "nihao_details", "shipments", id, JSON.stringify({ nihao_tracking: before }), JSON.stringify({ nihao_tracking: value }), "Ni Hao CSV upload", now),
    ];
  }));
  return result;
}

export type StatusResult = { saved: { shipment: LinkShipment; from: string; to: string; invoice: "made" | "failed" | null }[]; skipped: { name: string; reason: string }[] };

/** Saves the confirmed statuses, only where the shipment still has the status that was shown. Same follow-up as Edit shipment: a Draft invoice once the cargo is at Malabon. */
export async function saveStatusChanges(db: D1Database, changes: { id: string; from: string; to: string }[], userId: string): Promise<StatusResult> {
  const result: StatusResult = { saved: [], skipped: [] };
  if (!changes.length) return result;
  const byId = new Map((await readLinkShipments(db)).map((shipment) => [shipment.id, shipment]));
  for (const { id, from, to } of changes) {
    const shipment = byId.get(id);
    const name = shipment?.tracking_number ?? "A shipment";
    if (!shipment || shipment.archived || !shipment.tracking_number) { result.skipped.push({ name, reason: "The shipment is no longer open." }); continue; }
    const allowed = to === "Delivered" || niHaoStages.some(([stage]) => niHaoStatus(stage, shipment.service_type) === to);
    if (!allowed || rankOf(to, shipment.service_type) <= rankOf(from, shipment.service_type))
      throw new AdminError("A status in this form is not valid. Upload the file again.");
    const now = new Date().toISOString();
    const same = "id = ? AND status = ? AND archived_at IS NULL";
    const written = shipment.status !== from ? null : await db.batch([
      db.prepare(`INSERT INTO activity_log (id,admin_user_id,action,entity_type,entity_id,old_value,new_value,notes,created_at)
        SELECT ?,?,'change_status','shipments',?,?,?,'Ni Hao CSV upload',? WHERE EXISTS (SELECT 1 FROM shipments WHERE ${same})`)
        .bind(crypto.randomUUID(), userId, id, JSON.stringify({ status: from }), JSON.stringify({ status: to }), now, id, from),
      db.prepare(`UPDATE shipments SET status = ?, updated_at = ? WHERE ${same}`).bind(to, now, id, from),
    ]);
    if (!written?.at(-1)?.meta.changes) { result.skipped.push({ name, reason: "Its status was changed after the preview. Upload the file again." }); continue; }
    let invoice: "made" | "failed" | null = null;
    try { if (await autoDraftInvoice(db, id, userId)) invoice = "made"; }
    catch (error) { invoice = "failed"; console.error("Draft invoice after Ni Hao upload failed", error instanceof Error ? error.message : "Unknown error"); }
    result.saved.push({ shipment, from, to, invoice });
  }
  return result;
}

export type NewCustomer = { id: string; customer_code: string; full_name: string };
type NewShipment = { row: NiHaoRow; customer_id: string; china_warehouse: string; cargo_item: string; cargo_quantity: string; cargo_description: string; cbm: string; weight: string };
export type CreateResult = { created: { tracking: string; shipment: LinkShipment; notes: string[] }[]; skipped: { tracking: string; reason: string }[] };

const readNewCustomers = async (db: D1Database) =>
  (await db.prepare("SELECT id, customer_code, full_name FROM customers WHERE archived_at IS NULL ORDER BY customer_code").all<NewCustomer>()).results;

/** Ni Hao's number as our forms take it ("0.0176800001" is 0.01768). Blank when missing or zero. */
const measure = (value: string, decimals: number) => {
  const number = Number(value);
  return value && Number.isFinite(number) && number > 0 ? String(Number(number.toFixed(decimals))) : "";
};
const receivedDate = (value: string) => {
  const day = value.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && new Date(`${day}T00:00:00Z`).toJSON()?.slice(0, 10) === day ? day : "";
};
const isCancelled = (row: NiHaoRow) => row.status.toLowerCase().includes("cancelled");
const newStatus = (row: NiHaoRow) => niHaoStatus(row.status, "Sea Freight") ?? "Awaiting Supplier Dispatch";
const needsUnits = (item: string) => itemCategories[item] === "MOBILE / COMPUTERS / TABLETS";

function readRow(value: string): NiHaoRow {
  try {
    const row = JSON.parse(value) as NiHaoRow;
    if ((["tracking", "label", "courier", "weight", "cbm", "description", "received", "status"] as const)
      .every((name) => typeof row[name] === "string" && row[name].length <= 200) && trackingPattern.test(row.tracking)) return row;
  } catch { /* refused below */ }
  throw new AdminError("This form is not valid. Upload the file again.");
}

/** The fields of one new shipment carry its Ni Hao number: "new_customer:2610040014". */
function readNewShipments(form: FormData): NewShipment[] {
  return form.getAll("new").map((value) => {
    const row = readRow(String(value));
    const field = (name: string) => String(form.get(`new_${name}:${row.tracking}`) ?? "").trim();
    return {
      row, customer_id: field("customer"), china_warehouse: field("warehouse"), cargo_item: field("item"), cargo_quantity: field("units"),
      cargo_description: field("description"), cbm: measure(row.cbm, 6) || field("cbm"), weight: measure(row.weight, 3) || field("weight"),
    };
  });
}

/** Adds the confirmed new shipments, with the same checks, charge and Ni Hao estimate as Add shipment. */
export async function createNiHaoShipments(db: D1Database, items: NewShipment[], userId: string): Promise<CreateResult> {
  const result: CreateResult = { created: [], skipped: [] };
  if (!items.length) return result;
  const owner = new Map<string, string>();
  for (const shipment of await readLinkShipments(db)) for (const number of savedNumbers(shipment.saved)) owner.set(key(number), shipment.tracking_number ?? "another shipment");
  const customers = new Map((await readNewCustomers(db)).map((customer) => [customer.id, customer]));
  for (const item of items) {
    const { row } = item;
    const skip = (reason: string) => result.skipped.push({ tracking: row.tracking, reason });
    const customer = customers.get(item.customer_id);
    const holder = owner.get(key(row.tracking));
    if (holder) { skip(`Already saved on ${holder}. No new shipment was added.`); continue; }
    if (isCancelled(row)) { skip("Ni Hao cancelled this order."); continue; }
    if (!customer) { skip("Choose the customer. No shipment was added."); continue; }
    if (!(warehouses as readonly string[]).includes(item.china_warehouse)) { skip("Choose the China warehouse. No shipment was added."); continue; }
    if (!seaCargoItems.includes(item.cargo_item)) { skip("Choose the item type. No shipment was added."); continue; }
    if (needsUnits(item.cargo_item) && !item.cargo_quantity) { skip("Type how many units. No shipment was added."); continue; }
    if (!measure(item.cbm, 6) || !measure(item.weight, 3)) { skip("Type the CBM and weight. No shipment was added."); continue; }
    let id: string;
    const status = newStatus(row);
    try {
      const values = parseForm("shipments", new URLSearchParams({
        customer_id: customer.id, service_type: "Sea Freight", china_warehouse: item.china_warehouse, status, payment_status: "Unpaid",
        warehouse_received_date: receivedDate(row.received), cbm: item.cbm, weight_kg: item.weight, supplier_waybill_number: row.courier.slice(0, 120),
        cargo_description: item.cargo_description, cargo_item: item.cargo_item, cargo_quantity: needsUnits(item.cargo_item) ? item.cargo_quantity : "",
      })) as RecordData;
      const charge = resolveManualShipmentCharge(values, null);
      const cost = resolveNiHaoCost(null, null, niHaoEstimate(item.cargo_item, Number(values.cbm), Number(values.weight_kg), Number(values.cargo_quantity) || 1));
      id = await saveRecord(db, "shipments", {
        ...values, shipping_charge: charge.cost, shipping_charge_source: charge.source, nihao_cost: cost.cost, nihao_cost_source: cost.source, discount_amount: 0,
      }, userId, "", "");
    } catch (error) {
      if (!(error instanceof AdminError) && !(error instanceof ZodError)) console.error("New shipment from Ni Hao upload failed", error instanceof Error ? error.message : "Unknown error");
      skip(`${error instanceof AdminError ? error.message : error instanceof ZodError ? error.issues[0]?.message ?? "Check the details" : "It could not be saved"}. No shipment was added.`.replace("..", "."));
      continue;
    }
    owner.set(key(row.tracking), "another shipment");
    const notes: string[] = [];
    try { await saveNiHaoDetails(db, id, { nihao_no: null, nihao_doc_no: null, nihao_date: null, nihao_tracking: row.tracking }, userId); notes.push(`Ni Hao number: ${row.tracking}`); }
    catch (error) { notes.push(`The Ni Hao number could not be saved. Open the shipment and type ${row.tracking}.`); console.error("Ni Hao number of a new shipment failed", error instanceof Error ? error.message : "Unknown error"); }
    try { if (await autoDraftInvoice(db, id, userId)) notes.push("Draft invoice made"); }
    catch (error) { notes.push("The Draft invoice could not be made. Open the shipment and save it once."); console.error("Draft invoice after Ni Hao upload failed", error instanceof Error ? error.message : "Unknown error"); }
    const saved = await db.prepare("SELECT tracking_number, shipping_charge FROM shipments WHERE id = ?").bind(id).first<{ tracking_number: string; shipping_charge: number }>();
    result.created.push({ tracking: row.tracking, notes: [`Status: ${status}`, `KargoDoor charge: ${pesos(saved?.shipping_charge)}`, ...notes], shipment: {
      id, tracking_number: saved?.tracking_number ?? null, customer_code: customer.customer_code, item: item.cargo_description || item.cargo_item, service_type: "Sea Freight", status,
      cbm: Number(item.cbm), weight: Number(item.weight), courier: row.courier || null, archived: false, saved: row.tracking,
    } });
  }
  return result;
}

const niHaoEstimate = (item: string, cbm: number, weight: number, quantity: number) =>
  estimateNiHaoCost({ serviceType: "Sea Freight", category: itemCategories[item], cbm, weight, packageCount: 1, quantity });

const statusLabel = (status: string) =>
  status.split(",").map((part) => part.trim().replace(/_/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase())).filter(Boolean).join(", ") || "—";
const size = (cbm: unknown, weight: unknown) => {
  const show = (value: unknown, unit: string) => (value === null || value === undefined || value === "" ? "" : `${Number(value).toLocaleString("en-US", { maximumFractionDigits: 3 })} ${unit}`);
  return [show(cbm, "CBM"), show(weight, "kg")].filter(Boolean).join(" / ") || "—";
};
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const shipmentLink = (shipment: LinkShipment) =>
  `<a class="record-identifier" href="/admin/shipments?id=${esc(encodeURIComponent(shipment.id))}" target="_blank" rel="noopener">${esc(shipment.tracking_number ?? "Shipment")}</a>`;
const rowCells = (row: NiHaoRow) =>
  `<td data-label="Ni Hao order"><strong>${esc(row.tracking || `Row ${row.line}`)}</strong><small>${esc([row.label || "No box label", row.description].filter(Boolean).join(" · "))}</small>${row.courier ? `<small>Courier ${esc(row.courier)}</small>` : ""}</td>
   <td data-label="Ni Hao size">${esc(size(row.cbm, row.weight))}</td>
   <td data-label="Ni Hao says">${esc(statusLabel(row.status))}</td>`;
const shipmentCells = (shipment: LinkShipment) =>
  `<td data-label="KargoDoor shipment">${shipmentLink(shipment)}<small>${esc([shipment.customer_code, shipment.item].filter(Boolean).join(" · "))}${shipment.archived ? " · Archived" : ""}</small></td>
   <td data-label="Our size">${esc(size(shipment.cbm, shipment.weight))}</td>
   <td data-label="Our status">${esc(shipment.status)}</td>`;
const linkValue = (shipment: LinkShipment, row: NiHaoRow) => esc(`${shipment.id}|${row.tracking}|${shipment.saved}`);
/** Ignore hides the row for this preview only and leaves it out of the save. Nothing about it is stored. */
const ignoreButton = (name: string) =>
  `<td><button type="button" class="secondary nu-ignore" data-nihao-ignore aria-label="Ignore ${esc(name)}">Ignore</button></td>`;
const ignoreCell = (row: NiHaoRow) => ignoreButton(row.tracking || `row ${row.line}`);
const ignoredList = (text: string) => `<section id="nu-ignored" data-nihao-ignored hidden><h2>Ignored (<span data-nihao-count>0</span>)</h2>
    <p class="muted">${text}</p><ul></ul></section>`;
const heading = (label: string, n: number) => `<h2>${label} (<span data-nihao-count>${n}</span>)</h2>`;
const table = (heads: string[], body: string) =>
  `<div class="nu-table"><table><thead><tr>${heads.map((head) => `<th>${esc(head)}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table></div>`;

const css = `<style>
.nu-drop{border:2px dashed #9fb3e6;border-radius:12px;padding:22px;background:#f8faff;text-align:center}
.nu-drop.is-dragover{border-style:solid;border-color:#0753ad;background:#e7f0ff}
.nu-drop input{display:block;max-width:360px;margin:10px auto;background:#fff}
.nu-drop button{margin-top:6px}
.nu-sum{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:12px;margin-bottom:20px}
.nu-sum a{display:block;padding:14px 16px;border:1px solid #d5e4ed;border-radius:12px;background:#fff;color:#3d3d3a;text-decoration:none;font-weight:600}
.nu-sum b{display:block;font-size:1.7rem;line-height:1.2;color:#141413}
.nu-table td small{display:block;color:#3d3d3a;font-size:1rem}
.nu-table input[type=checkbox]{width:20px;height:20px;margin:0}
.nu-table select{display:block;margin:6px 0 0;min-width:0;max-width:460px}
.nu-table tbody td:nth-last-child(n+3){min-width:92px}
.nu-table .nu-ignore,#nu-ignored button{margin:0;white-space:nowrap}
.nu-table tr[hidden],#nu-ignored[hidden],section[data-nihao-group][hidden]{display:none}
#nu-ignored ul{margin:0;padding:0;list-style:none}
#nu-ignored li{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:8px 0;border-bottom:1px solid #d5e4ed}
.nu-new{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px 14px}
.nu-new label{margin:0}.nu-new label[hidden]{display:none}
.nu-table .nu-new select,.nu-table .nu-new input{display:block;width:100%;max-width:none;margin:4px 0 0}
.nu-new p{grid-column:1/-1;margin:0}
.nu-save{position:sticky;bottom:0;z-index:2;margin:0 0 20px;padding:12px 16px;border:1px solid #c6dce9;border-radius:12px;background:#fff}
@media(max-width:760px){.nu-sum{grid-template-columns:repeat(2,minmax(0,1fr))}
.nu-table table,.nu-table tbody{display:block}.nu-table thead{display:none}
.nu-table tr{display:block;padding:12px 0;border-bottom:1px solid #d5e4ed}
.nu-table td{display:block;padding:4px 0;border:0}
.nu-table td[data-label]::before{content:attr(data-label);display:block;font-size:1rem;color:#3d3d3a}
.nu-table select{max-width:100%}.nu-new{grid-template-columns:minmax(0,1fr)}}
</style><script src="/admin-nihao-upload.js?v=3" defer></script>`;

function uploadForm(csrf: string, again = false) {
  return `<section><h2>${again ? "Upload another file" : "Choose the file"}</h2>
    <p class="muted">In Ni Hao, open All Orders and press <strong>Export to Excel</strong>. Upload that file here as it is. Nothing is saved until you check the preview and confirm.</p>
    <form method="post" action="${niHaoUploadPath}" enctype="multipart/form-data" class="nu-drop" data-nihao-upload>${hidden("csrf", csrf)}
      <label>Ni Hao CSV file (up to 2 MB)<input type="file" name="file" accept=".csv,text/csv" required></label>
      <button type="submit">Show preview</button><p class="muted" role="status" data-nihao-upload-status>or drop the file here</p></form></section>`;
}

export function niHaoPreview(plan: NiHaoPlan, csrf: string) {
  const statusPlan = planStatusChanges(plan.linked);
  const says = (orders: OrderStatus[]) => orders.map((order) => `${esc(statusLabel(order.status))}<small>${esc(order.tracking)}</small>`).join("");
  const statuses = statusPlan.changes.length ? `<section id="nu-status" data-nihao-group>${heading("Status changes", statusPlan.changes.length)}
    <p class="muted">Ni Hao is further along than our admin on these shipments. Untick or ignore any you do not want to update.</p>
    ${table(["Update", "KargoDoor shipment", "Status now", "New status", "Ni Hao says", ""], statusPlan.changes.map(({ shipment, from, to, orders, missing }) =>
      `<tr><td><input type="checkbox" name="status" value="${esc(shipment.id)}"${missing.length ? "" : " checked"} aria-label="Update the status of ${esc(shipment.tracking_number ?? "shipment")}"></td>
        <td data-label="KargoDoor shipment">${shipmentLink(shipment)}<small>${esc([shipment.customer_code, shipment.item].filter(Boolean).join(" · "))}</small></td>
        <td data-label="Status now">${esc(from)}</td><td data-label="New status"><strong>${esc(to)}</strong>${missing.length ? `<small>Not ticked: ${esc(missing.join(", "))} is on this shipment but not in the file.</small>` : ""}</td>
        <td data-label="Ni Hao says">${says(orders)}</td>${ignoreButton(shipment.tracking_number ?? "shipment")}</tr>`).join(""))}</section>` : "";
  const held = statusPlan.held.length ? `<details class="admin-collapsible" id="nu-held"><summary>Different status, not changed (${statusPlan.held.length})</summary><section>
    ${table(["KargoDoor shipment", "Status now", "Ni Hao says", "Why"], statusPlan.held.map(({ shipment, orders, reason }) =>
      `<tr><td data-label="KargoDoor shipment">${shipmentLink(shipment)}<small>${esc([shipment.customer_code, shipment.item].filter(Boolean).join(" · "))}</small></td>
        <td data-label="Status now">${esc(shipment.status)}</td><td data-label="Ni Hao says">${says(orders)}</td><td data-label="Why">${esc(reason)}</td></tr>`).join(""))}</section></details>` : "";
  // The review step needs Ni Hao's status of every order. Conflicts are left out on purpose.
  const orders = [...plan.linked.map(({ row, shipment }) => ({ row, id: shipment.id })), ...[...plan.save, ...plan.needs].map(({ row }) => ({ row, id: "" }))]
    .map(({ row, id }) => hidden("order", `${row.tracking}|${id}|${row.status}`)).join("")
    // A new shipment is filled in from these.
    + plan.needs.filter(({ row }) => !isCancelled(row)).map(({ row }) => hidden("row", JSON.stringify(row))).join("");
  const option = (item: Needs, shipment: LinkShipment) =>
    `<option value="${linkValue(shipment, item.row)}">${esc([
      shipment.tracking_number ?? "No tracking no.", shipment.customer_code, shipment.item, size(shipment.cbm, shipment.weight), shipment.status,
      shipment === item.courierMatch ? "same courier no." : "", shipment.saved ? `has ${shipment.saved}, adds this one` : "",
    ].filter(Boolean).join(" · "))}</option>`;
  const save = plan.save.length ? `<section id="nu-save" data-nihao-group>${heading("Will link", plan.save.length)}
    <p class="muted">Matched by the KDOOR code on the box label: the customer has one shipment without a Ni Hao number and Ni Hao has one new order. Compare the sizes, and untick or ignore any that look wrong.</p>
    ${table(["Link", "Ni Hao order", "Ni Hao size", "Ni Hao says", "KargoDoor shipment", "Our size", "Our status", ""], plan.save.map(({ row, shipment }) =>
      `<tr><td><input type="checkbox" name="link" value="${linkValue(shipment, row)}" checked aria-label="Link ${esc(row.tracking)} to ${esc(shipment.tracking_number ?? "shipment")}"></td>${rowCells(row)}${shipmentCells(shipment)}${ignoreCell(row)}</tr>`).join(""))}</section>` : "";
  const needs = plan.needs.length ? `<section id="nu-needs" data-nihao-group>${heading("Needs a match", plan.needs.length)}
    <p class="muted">Pick the shipment once and the next upload will know it. If the order has no shipment yet, choose <strong>+ Create a new shipment</strong>. Leave it blank to decide later, or press Ignore to clear it from this list.</p>
    ${table(["Ni Hao order", "Ni Hao size", "Ni Hao says", "Which shipment is this?", ""], plan.needs.map((item) =>
      `<tr>${rowCells(item.row)}<td data-label="Which shipment is this?">${esc(item.reason)}${item.courierMatch ? `<small>The courier number matches ${esc(item.courierMatch.tracking_number ?? "one shipment")}.</small>` : ""}${item.options.length || !isCancelled(item.row)
        ? `<select name="link" aria-label="Shipment for ${esc(item.row.tracking)}"><option value="">Choose…</option>${isCancelled(item.row) ? "" : `<option value="new|${esc(item.row.tracking)}">+ Create a new shipment</option>`}${item.options.map((shipment) => option(item, shipment)).join("")}</select>`
        : `<small>Ni Hao cancelled this order.</small>`}</td>${ignoreCell(item.row)}</tr>`).join(""))}</section>` : "";
  const conflicts = plan.conflicts.length ? `<section id="nu-conflicts" data-nihao-group>${heading("Conflicts", plan.conflicts.length)}
    <p class="muted">These are never saved from here. If the shipment is wrong, fix it there and upload again. If the shipment is right, press Ignore: the shipment keeps its number.</p>
    ${table(["Ni Hao order", "Ni Hao size", "Ni Hao says", "Problem", ""], plan.conflicts.map(({ row, reason, shipments }) =>
      `<tr>${rowCells(row)}<td data-label="Problem">${esc(reason)}${shipments.length ? `<small>${shipments.map(shipmentLink).join(", ")}</small>` : ""}</td>${ignoreCell(row)}</tr>`).join(""))}</section>` : "";
  const linked = plan.linked.length ? `<details class="admin-collapsible" id="nu-linked"><summary>Already linked (${plan.linked.length})</summary><section>
    ${table(["Ni Hao order", "Ni Hao size", "Ni Hao says", "KargoDoor shipment", "Our size", "Our status"], plan.linked.map(({ row, shipment }) =>
      `<tr>${rowCells(row)}${shipmentCells(shipment)}</tr>`).join(""))}</section></details>` : "";
  const ignored = ignoredList("Left out of this upload. Nothing changes on the shipment, including its status. The next upload checks these orders again.");
  const canSave = statusPlan.changes.length > 0 || plan.save.length > 0 || plan.needs.some((item) => item.options.length || !isCancelled(item.row));
  const box = (id: string, n: number, label: string) => `<a href="#${id}"><b>${n}</b>${label}</a>`;
  return `${css}<p class="notice"><strong>Preview only. Nothing is saved yet.</strong> ${canSave ? "Next you will see a list of every change to confirm." : plan.linked.length ? "There is nothing to update from this file." : ""} Sizes, dates and prices of shipments you already have are never changed here.</p>
    <div class="nu-sum">${box("nu-status", statusPlan.changes.length, statusPlan.changes.length === 1 ? "Status change" : "Status changes")}${box("nu-save", plan.save.length, "Will link")}${box("nu-needs", plan.needs.length, "Needs a match")}${box("nu-conflicts", plan.conflicts.length, "Conflicts")}${box("nu-linked", plan.linked.length, "Already linked")}</div>
    <form method="post" action="${niHaoUploadPath}" data-nihao-confirm>${hidden("csrf", csrf)}${hidden("action", "review")}${orders}${statuses}${save}${needs}
      ${canSave ? `<div class="actions nu-save"><button type="submit">Review changes</button><a href="${niHaoUploadPath}">Cancel</a></div>` : ""}</form>
    ${conflicts}${ignored}${held}${linked}${canSave ? "" : `<p class="actions"><a class="button" href="${niHaoUploadPath}">Upload another file</a></p>`}`;
}

type Apply = { id: string; links: string[]; from?: string; to?: string };

/** The new shipments on the confirm page: Ni Hao's details as they are, and boxes for what the file does not say. */
function newShipmentsSection(rows: NiHaoRow[], customers: NewCustomer[]) {
  const perOrder = new Map<string, number>();
  for (const row of rows) perOrder.set(orderNumber(row.tracking), (perOrder.get(orderNumber(row.tracking)) ?? 0) + 1);
  const body = rows.map((row) => {
    const name = (field: string) => `name="new_${field}:${esc(row.tracking)}"`;
    const code = kdoorCode(row.label);
    const matches = code ? customers.filter((customer) => kdoorCode(customer.customer_code) === code) : [];
    const chosen = matches.length === 1 ? matches[0].id : "";
    const [cbm, weight] = [measure(row.cbm, 6), measure(row.weight, 3)];
    const price = (item: string) => {
      if (!cbm || !weight || needsUnits(item)) return "";
      const charge = manualShipmentRate({ service_type: "Sea Freight", cargo_item: item, cbm, weight_kg: weight });
      const cost = niHaoEstimate(item, Number(cbm), Number(weight), 1);
      return charge ? `KargoDoor charge ${pesos(charge.cost)}${cost ? `, Ni Hao cost about ${pesos(cost.cost)}` : ""}` : "";
    };
    const number = (field: string, label: string, max: string) => `<label>${label}<input type="number" ${name(field)} min="${max}" step="any" required></label>`;
    return `<tr><td><input type="checkbox" name="new" value="${esc(JSON.stringify(row))}" checked aria-label="Create a shipment for ${esc(row.tracking)}"></td>
      <td data-label="Ni Hao order"><strong>${esc(row.tracking)}</strong><small>${esc([row.label || "No box label", row.description].filter(Boolean).join(" · "))}</small>
        <small>${esc(size(cbm, weight))}</small>${row.courier ? `<small>Courier ${esc(row.courier)}</small>` : ""}${receivedDate(row.received) ? `<small>China received ${esc(receivedDate(row.received))}</small>` : ""}
        <small>Status: <b>${esc(newStatus(row))}</b></small></td>
      <td data-label="Details to complete"><div class="nu-new" data-nihao-new>
        <label>Customer<select ${name("customer")} required><option value="">Choose the customer</option>${customers.map((customer) =>
          `<option value="${esc(customer.id)}"${customer.id === chosen ? " selected" : ""}>${esc(`${customer.customer_code} · ${customer.full_name}`)}</option>`).join("")}</select></label>
        <label>China warehouse<select ${name("warehouse")} required><option value="">Choose the warehouse</option>${warehouses.filter((warehouse) => warehouse !== "Tongda Air Cargo").map((warehouse) => `<option>${esc(warehouse)}</option>`).join("")}</select></label>
        <label>Item type (sets the rate)<select ${name("item")} data-nihao-item required><option value="">Choose the item type</option>${seaCargoItems.map((item) =>
          `<option value="${esc(item)}" data-price="${esc(price(item))}"${needsUnits(item) ? " data-units" : ""}>${esc(item)}</option>`).join("")}</select></label>
        <label>Cargo description<input ${name("description")} value="${esc(row.description)}" maxlength="200"></label>
        <label data-nihao-units>Units (phones, computers, tablets)<input type="number" ${name("units")} min="1" step="1"></label>
        ${cbm ? "" : number("cbm", "CBM", "0.000001")}${weight ? "" : number("weight", "Weight (kg)", "0.001")}
        ${code && !chosen ? `<p>${esc(code)} is not in Customers. <a href="/admin/customers?new=1" target="_blank" rel="noopener">Add the customer</a> first, then upload again, or choose another one here.</p>` : ""}
        ${perOrder.get(orderNumber(row.tracking))! > 1 ? `<p>Another package of order ${esc(orderNumber(row.tracking))} is also in this list. Each row becomes its own shipment.</p>` : ""}
        <p class="muted" data-nihao-price role="status">The charge follows the KargoDoor rates.</p></div></td>${ignoreCell(row)}</tr>`;
  }).join("");
  return `<section id="nu-create" data-nihao-group>${heading("New shipments to create", rows.length)}
    <p class="muted">All are Sea Freight. Ni Hao's file does not say the warehouse or our item type, so choose those. KargoDoor gives the tracking number when you save.</p>
    ${table(["Create", "Ni Hao order", "Details to complete", ""], body)}</section>`;
}

/** Step 2: every change in one list, one tick per shipment. Still saves nothing. */
export function niHaoReview(shipments: LinkShipment[], choices: string[], ticked: string[], orders: string[], csrf: string, rows: NiHaoRow[] = [], customers: NewCustomer[] = []) {
  const links = choices.filter((choice) => !choice.startsWith("new|"));
  const wanted = new Set(choices.filter((choice) => choice.startsWith("new|")).map((choice) => choice.slice(4)));
  const fresh = rows.filter((row) => wanted.has(row.tracking) && !isCancelled(row));
  if (fresh.length !== wanted.size) throw new AdminError("This form is not valid. Upload the file again.");
  const { result, next } = checkLinks(shipments, links);
  const linkedTo = new Map(result.saved.map(({ tracking, shipment }) => [key(tracking), shipment.id]));
  const byId = new Map(shipments.map((shipment) => [shipment.id, next.has(shipment.id) ? { ...shipment, saved: next.get(shipment.id)!.join(", ") } : shipment]));
  const pairs = orders.flatMap((order) => {
    const [tracking, id = "", ...rest] = order.split("|");
    const shipment = byId.get(id || linkedTo.get(key(tracking)) || "");
    return shipment ? [{ row: { tracking, status: rest.join("|") }, shipment }] : [];
  });
  // A newly linked shipment follows Ni Hao's status too, unless one of its packages is not in the file.
  const changes = new Map(planStatusChanges(pairs).changes
    .filter(({ shipment, missing }) => ticked.includes(shipment.id) || (next.has(shipment.id) && !missing.length))
    .map((change) => [change.shipment.id, change]));
  const ids = [...new Set([...changes.keys(), ...next.keys()])];
  const skipped = result.skipped.length ? `<section><h2>Will not be saved</h2><ul>${result.skipped.map(({ tracking, reason }) => `<li><strong>${esc(tracking)}</strong>: ${esc(reason)}</li>`).join("")}</ul></section>` : "";
  if (!ids.length && !fresh.length) return `${css}<p class="notice"><strong>There is nothing to save.</strong> No change was ticked or chosen.</p>${skipped}${uploadForm(csrf, true)}`;
  const changeRows = ids.map((id) => {
    const shipment = byId.get(id)!;
    const change = changes.get(id);
    const added = result.saved.filter((item) => item.shipment.id === id).map((item) => item.tracking);
    const apply: Apply = { id, links: links.filter((link) => link.startsWith(`${id}|`) && added.includes(link.split("|")[1])), ...(change ? { from: change.from, to: change.to } : {}) };
    return `<tr><td><input type="checkbox" name="apply" value="${esc(JSON.stringify(apply))}" checked aria-label="Save the changes to ${esc(shipment.tracking_number ?? "shipment")}"></td>
      <td data-label="KargoDoor shipment">${shipmentLink(shipment)}<small>${esc([shipment.customer_code, shipment.item].filter(Boolean).join(" · "))}</small></td>
      <td data-label="Status now">${esc(shipment.status)}</td><td data-label="New status">${change ? esc(change.to) : "—"}</td>
      <td data-label="Ni Hao number">${added.length ? `Add ${esc(added.join(", "))}` : "No change"}</td>${ignoreButton(shipment.tracking_number ?? "shipment")}</tr>`;
  }).join("");
  const billing = [...[...changes.values()].map(({ to }) => to), ...fresh.map(newStatus)].some((to) => ["Malabon Warehouse", "Delivered"].includes(to));
  return `${css}<p class="notice"><strong>Please confirm. Nothing is saved yet.</strong> These are all the changes that will be made. Press Ignore to leave a shipment as it is.</p>
    <form method="post" action="${niHaoUploadPath}" data-nihao-apply>${hidden("csrf", csrf)}${hidden("action", "confirm")}
      ${ids.length ? `<section id="nu-changes" data-nihao-group>${heading("Changes to save", ids.length)}
      ${table(["Save", "KargoDoor shipment", "Status now", "New status", "Ni Hao number", ""], changeRows)}
      </section>` : ""}${fresh.length ? newShipmentsSection(fresh, customers) : ""}
      ${billing ? `<p class="muted">A shipment that reaches Malabon Warehouse (or goes straight to Delivered) also gets a Draft invoice if it has a shipping fee and no invoice yet, the same as when you edit it by hand. Malabon and Delivered dates are not filled in.</p>` : ""}
      <div class="actions nu-save"><button type="submit">Yes, save these changes</button><a href="${niHaoUploadPath}">Cancel</a></div></form>${ignoredList("These shipments stay as they are. The next upload checks them again.")}${skipped}`;
}

function readApply(values: string[]): Apply[] {
  return values.map((value) => {
    try {
      const { id, links, from, to } = JSON.parse(value) as Apply;
      if (typeof id === "string" && Array.isArray(links) && links.every((link) => typeof link === "string" && link.startsWith(`${id}|`))
        && [from, to].every((status) => status === undefined || typeof status === "string")) return { id, links, from, to };
    } catch { /* refused below */ }
    throw new AdminError("This form is not valid. Upload the file again.");
  });
}

function resultPage(links: SaveResult, statuses: StatusResult, news: CreateResult, csrf: string) {
  const lines = new Map<string, { shipment: LinkShipment; done: string[] }>();
  const add = (shipment: LinkShipment, text: string) => {
    const line = lines.get(shipment.id) ?? { shipment, done: [] };
    line.done.push(text);
    lines.set(shipment.id, line);
  };
  for (const { shipment, from, to, invoice } of statuses.saved) {
    add(shipment, `Status: ${from} → ${to}`);
    if (invoice) add(shipment, invoice === "made" ? "Draft invoice made" : "The Draft invoice could not be made. Open the shipment and save it once.");
  }
  for (const { tracking, shipment } of links.saved) add(shipment, `Ni Hao number added: ${tracking}`);
  const skipped = [...statuses.skipped, ...[...links.skipped, ...news.skipped].map(({ tracking, reason }) => ({ name: tracking, reason }))];
  const done = [news.created.length ? `${count(news.created.length, "new shipment")} created.` : "", lines.size ? `${count(lines.size, "shipment")} updated.` : ""].filter(Boolean).join(" ");
  return `${css}<p class="notice" role="status"><strong>${done || "Nothing was saved."}</strong>${done || skipped.length ? "" : " No shipment was ticked."}</p>
    ${news.created.length ? `<section><h2>New shipments</h2>${table(["KargoDoor shipment", "Saved"], news.created.map(({ shipment, notes }) =>
      `<tr><td data-label="KargoDoor shipment">${shipmentLink(shipment)}<small>${esc([shipment.customer_code, shipment.item].filter(Boolean).join(" · "))}</small></td><td data-label="Saved">${notes.map((text) => `<div>${esc(text)}</div>`).join("")}</td></tr>`).join(""))}</section>` : ""}
    ${lines.size ? `<section><h2>What changed</h2>${table(["KargoDoor shipment", "Changes saved"], [...lines.values()].map(({ shipment, done }) =>
      `<tr><td data-label="KargoDoor shipment">${shipmentLink(shipment)}<small>${esc([shipment.customer_code, shipment.item].filter(Boolean).join(" · "))}</small></td><td data-label="Changes saved">${done.map((text) => `<div>${esc(text)}</div>`).join("")}</td></tr>`).join(""))}
      <p class="muted">These are also in the Activity Log.</p></section>` : ""}
    ${skipped.length ? `<section><h2>Not saved</h2><ul>${skipped.map(({ name, reason }) => `<li><strong>${esc(name)}</strong>: ${esc(reason)}</li>`).join("")}</ul></section>` : ""}
    ${uploadForm(csrf, true)}`;
}

export async function niHaoUploadRequest(request: Request, envOverride?: AdminEnv): Promise<Response> {
  let userName = "";
  try {
    const env = envOverride ?? ((await getCloudflareContext()).env as unknown as AdminEnv);
    const user = await authenticate(request, env);
    userName = user.name;
    if (!adminOriginAllowed(env, new URL(request.url).origin)) throw new AdminError("Admin request origin is invalid.", 403);
    if (isRestrictedStaff(user)) throw new AdminError("This account can access only Quotations and Expenses.", 403);
    if (!canMutateAdmin(user)) throw new AdminError("Viewer access is read-only.", 403);
    const csrf = csrfToken(env, user.id, niHaoUploadPath);
    if (request.method !== "POST") return page(title, css + uploadForm(csrf), user.name);

    const tooBig = "The file is over 2 MB. Filter the orders in Ni Hao first, then export again.";
    if (Number(request.headers.get("content-length") ?? 0) > niHaoCsvMaxBytes + 64 * 1024) throw new AdminError(tooBig, 413);
    const form = await request.formData();
    checkCsrf(env, user.id, niHaoUploadPath, String(form.get("csrf") ?? ""));
    const all = (name: string) => form.getAll(name).map(String).filter(Boolean);
    if (form.get("action") === "review")
      return page(title, niHaoReview(await readLinkShipments(env.ADMIN_DB), all("link"), all("status"), all("order"), csrf,
        all("row").map(readRow), await readNewCustomers(env.ADMIN_DB)), user.name);
    if (form.get("action") === "confirm") {
      const apply = readApply(all("apply"));
      const fresh = readNewShipments(form);
      const links = await saveNiHaoLinks(env.ADMIN_DB, apply.flatMap((item) => item.links), user.id);
      const statuses = await saveStatusChanges(env.ADMIN_DB, apply.flatMap(({ id, from, to }) => (from && to ? [{ id, from, to }] : [])), user.id);
      const news = await createNiHaoShipments(env.ADMIN_DB, fresh, user.id);
      return page(title, resultPage(links, statuses, news, csrf), user.name);
    }
    const file = form.get("file");
    if (!(file instanceof File) || !file.size) throw new AdminError("Choose Ni Hao's CSV file first.");
    if (file.size > niHaoCsvMaxBytes) throw new AdminError(tooBig, 413);
    const text = await file.text();
    if (text.startsWith("PK")) throw new AdminError("This is an Excel workbook (.xlsx). Upload the CSV file exactly as Ni Hao exports it.");
    const plan = planNiHaoUpload(readNiHaoExport(text), await readLinkShipments(env.ADMIN_DB));
    return page(title, niHaoPreview(plan, csrf), user.name);
  } catch (error) {
    const err = error instanceof AdminError ? error : new AdminError("The Ni Hao file could not be read. Nothing was saved. Please try again.", 500);
    if (!(error instanceof AdminError)) console.error("KargoDoor Ni Hao upload failed", error instanceof Error ? error.message : "Unknown error");
    return page(title, `<p class="notice" role="alert">${esc(err.message)}</p><p class="actions"><a class="button" href="${niHaoUploadPath}">Try again</a></p>`, userName, err.status);
  }
}
