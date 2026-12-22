import type { D1Database } from "@cloudflare/workers-types";
import { esc } from "./ui";
import { niHaoExpenseCategory } from "./nihao-payment";

// The two lists Money Today had, now where the work is done (Em, 2026-12-22):
// Shipments to Bill on Invoices & Payments, Ni Hao to Pay on Expenses.

export type NiHaoDue = { id: string; tracking_number: string | null; full_name: string; status: string; nihao_cost: string | null; nihao_cost_source: string | null };

/** Active shipments with no Ni Hao payment saved yet. */
export async function readNiHaoDue(db: D1Database) {
  return (await db
    .prepare(
      `SELECT s.id, s.tracking_number, c.full_name, s.status,
        CAST(s.nihao_cost AS TEXT) AS nihao_cost, s.nihao_cost_source
      FROM shipments s
      JOIN customers c ON c.id = s.customer_id
      WHERE s.status != 'Cancelled'
        AND s.archived_at IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM expenses e
          WHERE e.category = ?
            AND e.tracking_number = s.tracking_number
        )
      ORDER BY s.nihao_cost IS NULL, s.nihao_cost DESC, s.created_at ASC`,
    )
    .bind(niHaoExpenseCategory)
    .all<NiHaoDue>()).results;
}

function listSection(id: string, title: string, total: string, headings: string[], rows: string[][], note: string, extra = "") {
  return `<section id="${id}"><h2>${title} <span class="todo-total">Total: ${esc(total)}</span></h2>
    ${rows.length ? `<div class="table"><table class="todo-list"><thead><tr>${headings.map((heading, i) => `<th${i === headings.length - 2 ? ' class="todo-num"' : ""}>${heading}</th>`).join("")}</tr></thead>
    <tbody>${rows.map((row) => `<tr>${row.map((cell, i) => `<td${i === row.length - 2 ? ' class="todo-num"' : ""}>${cell}</td>`).join("")}</tr>`).join("")}</tbody></table></div>` : ""}
    <p class="muted">${note}</p>${extra}
    <style>.todo-later{margin-top:8px}.todo-later>summary{cursor:pointer;color:#003b9f;font-weight:700;padding:6px 0}.todo-total{font-size:1.06rem;margin-left:8px;color:#0b1f45}.todo-list .todo-num{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
@media(max-width:620px){.table table.todo-list{min-width:0!important}.todo-list thead{display:none}.todo-list tr{display:flex;flex-wrap:wrap;align-items:center;gap:6px 14px;padding:12px;border-bottom:1px solid #d5e4ed}.todo-list td{display:block;min-width:0;padding:0;border:0}.todo-list td:nth-child(2){flex:1 1 40%}.todo-list td:last-child{margin-left:auto}}</style></section>`;
}

const shipmentLink = (id: unknown, tracking: unknown) => `<a href="/admin/shipments?id=${encodeURIComponent(String(id))}">${esc(tracking || "No tracking yet")}</a>`;

/**
 * Shipments at Malabon without an issued invoice. Cargo still on the way is
 * folded below, since customers are billed only once it reaches Malabon.
 * Empty when every shipment is billed.
 */
export async function shipmentsToBill(db: D1Database, canWrite: boolean) {
  const { readUnbilledShipments, readyToBill, financePesos } = await import("./finance-summary");
  const { results } = await readUnbilledShipments(db);
  if (!results.length) return "";
  const ready = results.filter(readyToBill);
  const onTheWay = results.filter((row) => !readyToBill(row));
  const total = (rows: typeof results) => financePesos(rows.reduce((sum, row) => sum + BigInt(row.amount), BigInt(0)));
  const later = onTheWay.length ? `<details class="todo-later"><summary>On the way: ${onTheWay.length} ${onTheWay.length === 1 ? "shipment" : "shipments"}, ${esc(total(onTheWay))}. Bill when at Malabon.</summary>
    <div class="table"><table class="todo-list"><tbody>${onTheWay.map((row) => `<tr><td>${shipmentLink(row.id, row.tracking_number)}</td><td>${esc(row.full_name)}</td><td>${esc(row.status)}</td><td class="todo-num"><strong>${esc(financePesos(BigInt(row.amount)))}</strong></td></tr>`).join("")}</tbody></table></div></details>` : "";
  const readyRows = ready.map((row) => [
    shipmentLink(row.id, row.tracking_number), esc(row.full_name), esc(row.status), row.draft_invoice_id ? "Draft (not issued)" : "None",
    `<strong>${esc(financePesos(BigInt(row.amount)))}</strong>`,
    row.draft_invoice_id ? `<a href="/admin/invoices?id=${encodeURIComponent(row.draft_invoice_id)}">Issue invoice</a>`
      : canWrite ? `<a href="/admin/invoices?new=1&amp;shipment_id=${encodeURIComponent(row.id)}">Create invoice</a>` : "",
  ]);
  return listSection("to-bill", "Shipments to Bill", total(ready), ["Tracking", "Customer", "Status", "Invoice", "Shipping + delivery", ""], readyRows,
    ready.length ? "At Malabon, no issued invoice yet." : "Nothing at Malabon to bill right now.", later);
}

/** Active shipments whose Ni Hao cost is not paid yet; empty when there are none. */
export async function niHaoToPay(db: D1Database, canWrite: boolean) {
  const { financePesos } = await import("./finance-summary");
  const due = await readNiHaoDue(db);
  if (!due.length) return "";
  const total = due.reduce((sum, row) => sum + BigInt(row.nihao_cost ?? "0"), BigInt(0));
  return listSection("nihao-to-pay", "Ni Hao to Pay", financePesos(total), ["Tracking", "Customer", "Status", "Ni Hao cost", ""], due.map((row) => [
    shipmentLink(row.id, row.tracking_number), esc(row.full_name), esc(row.status),
    row.nihao_cost === null ? '<span class="muted">Not entered</span>' : `<strong>${esc(financePesos(BigInt(row.nihao_cost)))}</strong>${row.nihao_cost_source === "estimate" ? " (estimate)" : ""}`,
    canWrite ? `<a href="/admin/shipments?id=${encodeURIComponent(row.id)}&amp;edit=1#nihao-payment">Mark Ni Hao paid</a>` : "",
  ]), "After you pay, tap Mark Ni Hao paid and add the transfer fee there.");
}
