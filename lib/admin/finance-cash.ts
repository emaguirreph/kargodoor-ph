import type { D1Database } from "@cloudflare/workers-types";
import { z } from "zod";
import { cashEntrySchema, type RecordData } from "./validation";
import { AdminError } from "./security";
import { esc, hidden, input, page, pesos } from "./ui";
import { philippineToday } from "./finance-dates";
import { bankAccountLabel, bankAccountSelect, kargodoorBankAccounts } from "./bank-accounts";

const path = "/admin/finance/cash";
export const cashTypes = new Set(["Opening Cash Balance", "Owner Contribution", "Other Cash Received", "Customer Payment Received", "Adjustment Increase"]);
/** The types the form offers. Older types stay valid for saved records. */
const moneyInTypes = ["Owner Contribution", "Other Cash Received", "Adjustment Increase", "Adjustment Decrease", "Opening Cash Balance"] as const;
const receivableType = "Customer Reimbursement Due";

type CashEntry = RecordData & { id: string; entry_date: string; entry_type: string; amount: number; bank_account: string | null; customer_name: string | null; customer_code: string | null };

function amountInput(values: RecordData) {
  const amount = values.amount;
  const value = amount === undefined || amount === null ? "" : (Number(amount) / 100).toFixed(2);
  return `<label>Amount (PHP) *<input name="amount" type="number" min="0.01" max="1000000000" step="0.01" required value="${esc(value)}"></label>`;
}

function selectField(name: string, label: string, options: readonly string[], value: unknown, prompt: string) {
  return `<label>${esc(label)}<select name="${name}"><option value="">${esc(prompt)}</option>${options.map((option) => `<option value="${esc(option)}"${value === option ? " selected" : ""}>${esc(option)}</option>`).join("")}</select></label>`;
}

async function saveCashEntry(db: D1Database, form: URLSearchParams) {
  const allowed = ["entry_date", "entry_type", "customer_id", "related_entry_id", "amount", "reference_number", "notes", "bank_account", "csrf"];
  for (const key of form.keys()) if (!allowed.includes(key) || form.getAll(key).length !== 1) throw new AdminError("Unexpected or repeated cash entry field.");
  const values = cashEntrySchema.parse(Object.fromEntries(allowed.filter((key) => key !== "csrf").map((key) => [key, form.get(key) ?? ""])));
  if (values.related_entry_id) {
    const related = await db.prepare("SELECT customer_id, entry_type FROM finance_cash_entries WHERE id = ?").bind(values.related_entry_id).first<{ customer_id: string | null; entry_type: string }>();
    if (!related || related.entry_type !== receivableType || related.customer_id !== values.customer_id) throw new AdminError("Choose an outstanding balance due for this customer payment.");
  }
  const now = new Date().toISOString();
  await db.prepare(`INSERT INTO finance_cash_entries (id, entry_date, entry_type, customer_id, related_entry_id, amount, reference_number, notes, bank_account, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(crypto.randomUUID(), values.entry_date, values.entry_type, values.customer_id, values.related_entry_id, values.amount, values.reference_number, values.notes, values.bank_account, now, now).run();
}

export async function financeCashPage(db: D1Database, url: URL, user: string, csrf: string, canWrite = true) {
  const add = url.searchParams.get("new") === "1";
  if (add) {
    const selected = url.searchParams.get("type") ?? "";
    const account = url.searchParams.get("bank_account") ?? "";
    const form: RecordData = {
      entry_type: moneyInTypes.includes(selected as never) ? selected : "",
      entry_date: philippineToday(),
      bank_account: kargodoorBankAccounts.some((option) => option.id === account) ? account : "",
    };
    return page("Add money in", `<section><p class="notice"><strong>Only for money that is not a customer payment</strong>, such as money Em or Archie puts in. Record customer payments on their invoice.</p>
      <form method="post" action="${path}">${hidden("csrf", csrf)}<div class="grid">
      ${selectField("entry_type", "Type *", moneyInTypes, form.entry_type || "Owner Contribution", "Select type")}
      ${input("entry_date", "Date", form, "date", true)}
      ${amountInput(form)}
      ${bankAccountSelect("bank_account", "Account", kargodoorBankAccounts, form.bank_account, "Owners' own cash")}
      ${input("reference_number", "Reference number", form)}
      <label class="wide">Notes *<textarea name="notes" required maxlength="4000"></textarea></label></div>
      <p class="muted">Owner Contribution: money the owners put in. Adjustment: a correction only, say why in Notes. Opening Cash Balance: restarts the balances from that date, so use it only for a new starting balance.</p>
      <div class="actions"><button type="submit">Save</button><a href="/admin/finance/ledger">Cancel</a></div></form></section>`, user, 200, {}, canWrite);
  }
  const { results } = await db.prepare(`SELECT e.id, e.entry_date, e.entry_type, e.amount, e.bank_account, e.reference_number, e.notes, c.full_name AS customer_name, c.customer_code
    FROM finance_cash_entries e LEFT JOIN customers c ON c.id = e.customer_id ORDER BY e.entry_date DESC, e.created_at DESC`).all<CashEntry>();
  const rows = results.map((entry) => `<tr><td>${esc(entry.entry_date)}</td><td><strong>${esc(entry.entry_type)}</strong></td><td>${esc(entry.customer_name ? `${entry.customer_name} (${entry.customer_code})` : "—")}</td><td>${esc(pesos(entry.amount))}</td><td>${esc(bankAccountLabel(entry.bank_account)) || "—"}</td><td>${esc(entry.reference_number) || "—"}</td><td>${esc(entry.notes)}</td></tr>`).join("") || `<tr><td colspan="7">No records yet.</td></tr>`;
  // Reached from an owner-money row on the Money page; everything else is there.
  return page("Money in (not sales)", `<section><div class="actions"><a href="/admin/finance/ledger">← Back to Money</a>${canWrite ? `<a class="button" href="${path}?new=1">+ Add money in</a>` : ""}</div>
    <p class="muted">Opening cash, owner money and corrections. Customer payments belong on their invoice.</p>
    <div class="table"><table><thead><tr><th>Date</th><th>Type</th><th>Customer</th><th>Amount</th><th>Account</th><th>Reference</th><th>Notes</th></tr></thead><tbody>${rows}</tbody></table></div></section>`, user, 200, {}, canWrite);
}

export async function mutateFinanceCash(db: D1Database, form: URLSearchParams) {
  await saveCashEntry(db, form);
  return "saved";
}

export async function readManualCashSummary(db: D1Database, asOf: string) {
  let results: { id: string; entry_date: string; entry_type: string; related_entry_id: string | null; amount: string }[];
  try {
    ({ results } = await db.prepare("SELECT id, entry_date, entry_type, related_entry_id, amount FROM finance_cash_entries WHERE entry_date <= ?").bind(asOf).all<{ id: string; entry_date: string; entry_type: string; related_entry_id: string | null; amount: string }>());
  } catch (error) {
    if (error instanceof Error && /no such table: finance_cash_entries/i.test(error.message))
      return { cash: BigInt(0), receivable: BigInt(0) };
    throw error;
  }
  let cash = BigInt(0); const due = new Map<string, bigint>(); const paid = new Map<string, bigint>();
  for (const entry of results) {
    const amount = BigInt(entry.amount);
    if (cashTypes.has(entry.entry_type)) cash += amount;
    if (entry.entry_type === "Adjustment Decrease") cash -= amount;
    if (entry.entry_type === receivableType) due.set(entry.id, amount);
    if (entry.entry_type === "Customer Payment Received" && entry.related_entry_id) paid.set(entry.related_entry_id, (paid.get(entry.related_entry_id) ?? BigInt(0)) + amount);
  }
  let receivable = BigInt(0);
  for (const [id, amount] of due) { const balance = amount - (paid.get(id) ?? BigInt(0)); if (balance > 0) receivable += balance; }
  return { cash, receivable };
}

export type CashOnHand = {
  openingDate: string;
  opening: bigint;
  ownerAndOther: bigint;
  collections: bigint;
  expenses: bigint;
  total: bigint;
};

// Starts from the latest Opening Cash Balance on or before asOf: that balance
// already reflects everything paid or received before its date. Without one,
// every recorded flow counts. Ni Hao costs saved only on shipments are not
// cash out until they are recorded as expenses.
export async function readCashOnHand(db: D1Database, asOf: string): Promise<CashOnHand> {
  let entries: { entry_date: string; entry_type: string; amount: string }[] = [];
  try {
    ({ results: entries } = await db.prepare(`SELECT entry_date, entry_type, CAST(amount AS TEXT) AS amount
      FROM finance_cash_entries WHERE entry_date <= ? ORDER BY entry_date DESC, created_at DESC`)
      .bind(asOf).all<{ entry_date: string; entry_type: string; amount: string }>());
  } catch (error) {
    if (!(error instanceof Error && /no such table: finance_cash_entries/i.test(error.message))) throw error;
  }
  const openingEntry = entries.find((entry) => entry.entry_type === "Opening Cash Balance");
  const start = openingEntry?.entry_date ?? "";
  let ownerAndOther = BigInt(0);
  for (const entry of entries) {
    if (entry.entry_date < start || entry.entry_type === "Opening Cash Balance") continue;
    if (cashTypes.has(entry.entry_type)) ownerAndOther += BigInt(entry.amount);
    if (entry.entry_type === "Adjustment Decrease") ownerAndOther -= BigInt(entry.amount);
  }
  const sums = await db.prepare(`SELECT
      (SELECT CAST(COALESCE(SUM(p.amount), 0) AS TEXT) FROM payments p JOIN invoices i ON i.id = p.invoice_id
        WHERE i.archived_at IS NULL AND p.payment_date >= ? AND p.payment_date <= ?) AS collections,
      (SELECT CAST(COALESCE(SUM(amount), 0) AS TEXT) FROM expenses
        WHERE expense_date >= ? AND expense_date <= ?) AS expenses`)
    .bind(start, asOf, start, asOf).first<{ collections: string; expenses: string }>();
  const opening = BigInt(openingEntry?.amount ?? "0");
  const collections = BigInt(sums?.collections ?? "0");
  const expenses = BigInt(sums?.expenses ?? "0");
  return {
    openingDate: start,
    opening,
    ownerAndOther,
    collections,
    expenses,
    total: opening + ownerAndOther + collections - expenses,
  };
}
