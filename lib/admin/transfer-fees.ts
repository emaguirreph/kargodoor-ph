import type { D1Database } from "@cloudflare/workers-types";
import { expenseSchema } from "./validation";
import { AdminError, type AdminUser } from "./security";
import { esc, hidden, pesos } from "./ui";
import { philippineToday } from "./finance-dates";
import { transferFeeCategory } from "./nihao-payment";

/**
 * The ₱30 transfer fee on every shipment, made visible.
 *
 * The customer pays one shipping fee that already includes ₱30 (rule agreed
 * with Em 2026-11-03). Inside the admin we show it apart from the KargoDoor
 * base fee, and next to it the fees KargoDoor actually paid for that
 * shipment: the bank fee to Ni Hao (saved by Mark Ni Hao paid, with the
 * tracking number). GCash to UnionBank fees are saved once per transfer on
 * the Money page, so they count in Reports & BIR but not per shipment.
 */
export type TransferFeePaid = { date: string; description: string; amount: number };

/** Bank / Payment Fees expenses linked to this tracking number, oldest first. */
export async function readTransferFeesPaid(db: D1Database, trackingNumber: unknown): Promise<TransferFeePaid[]> {
  const tracking = String(trackingNumber ?? "").trim();
  if (!tracking) return [];
  const rows = await db.prepare(`SELECT expense_date, description, amount FROM expenses
    WHERE category = ? AND tracking_number = ? COLLATE NOCASE ORDER BY expense_date, created_at`)
    .bind(transferFeeCategory, tracking).all<{ expense_date: string; description: string; amount: number }>();
  return rows.results.map((row) => ({ date: row.expense_date, description: row.description, amount: Number(row.amount) }));
}

/** Short name for a fee row: "UnionBank to Ni Hao", "GCash to UnionBank"... */
export function transferFeeLeg(description: string) {
  const match = /^Transfer fee: (.+?) for /.exec(description);
  return match ? match[1]! : description;
}

/** "₱500.00 base + ₱30.00 transfer fee" split of the KargoDoor freight charge. */
export function splitFreightCharge(shippingCharge: unknown, transferFeeCollected: unknown) {
  const charge = Number(shippingCharge ?? 0) || 0;
  const fee = Math.min(Math.max(Number(transferFeeCollected ?? 0) || 0, 0), charge);
  return { base: charge - fee, fee, charge };
}

/** The places KargoDoor money can move between. "cash" is Em and Archie's own money. */
export const moneyPlaces = { "kd-gcash": "GCash", "kd-unionbank": "UnionBank", cash: "Owners" } as const;
type MoneyPlace = keyof typeof moneyPlaces;
const isPlace = (value: string): value is MoneyPlace => Object.hasOwn(moneyPlaces, value);

const allowedFields = ["csrf", "action", "from_account", "to_account", "expense_date", "moved_amount", "amount", "reference_number", "notes"];

/**
 * Moving money between UnionBank, GCash and the owners is recorded once per
 * transfer, not per shipment (one transfer usually covers several customers;
 * Em, 2026-11-03). Only the fee is an expense; the money moved is neither
 * income nor cost. UnionBank to Owners is paying the owners back.
 */
export async function recordMoneyMove(db: D1Database, form: URLSearchParams, user: AdminUser) {
  for (const key of form.keys()) {
    if (!allowedFields.includes(key) || form.getAll(key).length !== 1)
      throw new AdminError("Unexpected or repeated form field.");
  }
  const from = form.get("from_account") ?? "";
  const to = form.get("to_account") ?? "";
  if (!isPlace(from) || !isPlace(to)) throw new AdminError("Choose where the money came from and where it went.");
  if (from === to) throw new AdminError("From and To must be different.");
  const movedRaw = (form.get("moved_amount") ?? "").trim();
  if (!(/^\d{1,9}(\.\d{1,2})?$/.test(movedRaw) && Number(movedRaw) > 0))
    throw new AdminError("Enter the amount moved in pesos, like 2500.00.");
  const moved = Math.round(Number(movedRaw) * 100);
  const feeRaw = (form.get("amount") ?? "").trim();
  const reference = (form.get("reference_number") ?? "").trim().slice(0, 160) || null;
  const notes = (form.get("notes") ?? "").trim().slice(0, 4000) || null;
  const date = form.get("expense_date") ?? "";
  // The fee is a business expense paid from the sending account; the money moved is not.
  const fee = feeRaw && Number(feeRaw) !== 0 ? expenseSchema.parse({
    expense_date: date,
    category: transferFeeCategory,
    payee: moneyPlaces[from],
    description: `Transfer fee: ${moneyPlaces[from]} to ${moneyPlaces[to]} (moved ${pesos(moved)})`,
    amount: feeRaw,
    payment_method: from === "kd-gcash" ? "GCash" : from === "kd-unionbank" ? "Bank Transfer" : "Cash",
    reference_number: reference ?? "",
    tracking_number: "",
    notes: notes ?? "",
    paid_from_account: from === "cash" ? "" : from,
    paid_to_account: "",
  }) : null;
  const transferDate = fee?.expense_date ?? expenseSchema.shape.expense_date.parse(date);
  const now = new Date().toISOString();
  const transferId = crypto.randomUUID();
  const expenseId = fee ? crypto.randomUUID() : null;
  await db.batch([
    ...(fee ? [db.prepare(`INSERT INTO expenses
      (id, expense_date, category, payee, description, amount, payment_method,
       reference_number, tracking_number, notes, paid_from_account, created_by_admin_user_id, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?)`)
      .bind(expenseId, fee.expense_date, fee.category, fee.payee, fee.description, fee.amount,
        fee.payment_method, fee.reference_number, fee.notes, fee.paid_from_account ?? null, user.id || null, now, now)] : []),
    db.prepare(`INSERT INTO account_transfers (id, transfer_date, from_account, to_account, amount, fee_expense_id, reference_number, notes, created_by_admin_user_id, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(transferId, transferDate, from, to, moved, expenseId, reference, notes, user.id || null, now),
    db.prepare(`INSERT INTO activity_log (id,admin_user_id,action,entity_type,entity_id,old_value,new_value,notes,created_at)
      VALUES (?, ?, 'money_moved', 'account_transfers', ?, NULL, ?, ?, ?)`)
      .bind(crypto.randomUUID(), user.id || null, transferId,
        JSON.stringify({ from, to, moved, fee: fee?.amount ?? 0, fee_expense_id: expenseId, transfer_date: transferDate }),
        `${moneyPlaces[from]} moved to ${moneyPlaces[to]}.`, now),
  ]);
  return transferId;
}

/** "Move money" form on the Money page, closed until needed. */
export function moveMoneySection(options: { path: string; csrf: string }) {
  const select = (name: string, label: string, value: MoneyPlace) => `<label>${label} *<select name="${name}">${Object.entries(moneyPlaces)
    .map(([id, text]) => `<option value="${id}"${id === value ? " selected" : ""}>${text}${id === "cash" ? " (Em & Archie's own money)" : ""}</option>`.replace("Em &", "Em &amp;")).join("")}</select></label>`;
  return `<details class="card admin-collapsible" id="move-money"><summary>Move money between accounts</summary>
    <p class="muted">Use this for GCash to UnionBank, or to pay the owners back (UnionBank to Owners). It is not income or an expense; only the fee is.</p>
    <form method="post" action="${esc(options.path)}">
      ${hidden("csrf", options.csrf)}${hidden("action", "move_money")}
      <div class="grid">
        ${select("from_account", "From", "kd-gcash")}${select("to_account", "To", "kd-unionbank")}
        <label>Date moved *<input name="expense_date" type="date" required value="${esc(philippineToday())}"></label>
        <label>Amount moved (PHP) *<input name="moved_amount" type="number" min="0.01" max="9999999" step="0.01" required placeholder="e.g. 2500.00"></label>
        <label>Transfer fee (PHP)<input name="amount" type="number" min="0" max="1000000" step="0.01" placeholder="0 if none"></label>
        <label>Reference no.<input name="reference_number" maxlength="160"></label>
        <label class="wide">Notes<input name="notes" maxlength="1000"></label>
      </div>
      <div class="actions"><button type="submit">Save transfer</button></div>
    </form></details>`;
}

/** One line for the shipment page: "₱15.00 UnionBank to Ni Hao · ₱15.00 GCash to UnionBank". */
export function transferFeesPaidSummary(fees: TransferFeePaid[]) {
  if (!fees.length) return "";
  return fees.map((fee) => `${pesos(fee.amount)} ${transferFeeLeg(fee.description)}`).join(" · ");
}

/** "Transfer fee" box in the green KargoDoor part of Edit shipment. */
export function transferFeeSection(options: {
  shippingCharge: unknown;
  transferFeeCollected: unknown;
  fees: TransferFeePaid[];
}) {
  const { base, fee, charge } = splitFreightCharge(options.shippingCharge, options.transferFeeCollected);
  const paid = options.fees.reduce((sum, row) => sum + row.amount, 0);
  const split = fee > 0
    ? `<p><strong>${esc(pesos(base))}</strong> KargoDoor base fee + <strong>${esc(pesos(fee))}</strong> transfer fee = ${esc(pesos(charge))} shipping fee. The customer sees one shipping fee of ${esc(pesos(charge))}.</p>`
    : `<p class="muted">No transfer fee is included in this shipment's charge.</p>`;
  const list = options.fees.length
    ? `<ul class="transfer-fee-list">${options.fees.map((row) => `<li>${esc(row.date)} · ${esc(transferFeeLeg(row.description))} · ${esc(pesos(row.amount))}</li>`).join("")}</ul>
      <p class="muted">Paid ${esc(pesos(paid))}${fee > 0 ? ` of ${esc(pesos(fee))} collected${paid > fee ? ` (${esc(pesos(paid - fee))} more than collected)` : paid < fee ? ` (${esc(pesos(fee - paid))} left over)` : ""}` : ""}.</p>`
    : `<p class="muted">No transfer fee to Ni Hao saved yet. It is saved with Mark Ni Hao paid.</p>`;
  return `<div class="shipment-pay-box" id="transfer-fee">
    <h4>Transfer fee</h4>
    ${split}${list}
    <p class="muted">GCash to UnionBank transfers are saved once per transfer on the <a href="/admin/finance/ledger#move-money">Money</a> page.</p>
  </div>`;
}
