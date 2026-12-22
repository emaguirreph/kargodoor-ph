import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import type { D1Database } from "@cloudflare/workers-types";
import { financeDashboard, readFinanceSummary, financePesos } from "../../lib/admin/finance-summary";
import { financeRange, philippineToday } from "../../lib/admin/finance-dates";
import { finance, marginSummarySql } from "../../lib/admin/reports";

export const now = new Date("2026-09-08T16:30:00Z");
export const all = { from: "", to: "" };
export function fixture() {
  const sql = new DatabaseSync(":memory:");
  sql.exec("PRAGMA foreign_keys=ON");
  for (const file of ["0001_phase1.sql", "0002_freight_cost.sql", "0003_invoices_payments.sql", "0004_public_tracking.sql", "0005_expenses.sql", "0006_admin_viewer_role.sql", "0007_staff_follow_up.sql", "0008_customer_accounts.sql"])
    sql.exec(readFileSync(`migrations/admin/${file}`, "utf8"));
  sql.exec("ALTER TABLE shipments ADD COLUMN archived_at TEXT");
  sql.exec("ALTER TABLE invoices ADD COLUMN archived_at TEXT");
  sql.exec("ALTER TABLE shipments ADD COLUMN nihao_cost_source TEXT");
  sql.exec(readFileSync("migrations/admin/0033_transfer_fee_collected.sql", "utf8"));
  // This fixture has no quotations table: run only the shipment and invoice columns.
  sql.exec(readFileSync("migrations/admin/0049_discount_additional_fee.sql", "utf8").split(";").filter((statement) => !/TABLE quotations/.test(statement)).join(";"));
  sql.exec("INSERT INTO customers VALUES ('c','KDOOR0001','Test customer',NULL,'12345',NULL,NULL,NULL,'2026-01-01','2026-01-01')");
  const queries: string[] = [];
  const db = { prepare(query: string) {
    queries.push(query);
    assert.match(query.trim(), /^SELECT\b/i, "dashboard database access must be SELECT only");
    let args: (string | number | null)[] = [];
    return {
      bind(...values: (string | number | null)[]) { args = values; return this; },
      async first() { return sql.prepare(query).get(...args) ?? null; },
      async all() { return { results: sql.prepare(query).all(...args) }; },
      async run() { throw new Error("Dashboard attempted a write"); },
    };
  } } as unknown as D1Database;
  function shipment(charge = BigInt(0), cost: bigint | null = null, date: string | null = "2026-09-08", status = "In Transit", created = "2026-09-01T16:30:00Z") {
    const id = randomUUID();
    sql.prepare(`INSERT INTO shipments (id,customer_id,tracking_number,service_type,china_warehouse,cbm,weight_kg,status,
      shipping_charge,delivery_charge,payment_status,created_at,updated_at,nihao_cost,warehouse_received_date)
      VALUES (?,'c',?,'Sea Freight','Guangzhou',1,1,?,?,0,'Unpaid',?,?,?,?)`)
      .run(id, id, status, charge, created, created, cost, date);
    return id;
  }
  function invoice(total = BigInt(1000000), date: string | null = "2026-09-08", status = "Unpaid", other = BigInt(0), sid = shipment()) {
    const id = randomUUID();
    sql.prepare(`INSERT INTO invoices (id,invoice_number,customer_id,shipment_id,subtotal,delivery_charge,total,status,issued_at,created_at,updated_at,other_charge)
      VALUES (?,?,'c',?,?,0,?,?,?,'2026-09-08','2026-09-08',?)`).run(id, id, sid, total, total, status, date, other);
    return id;
  }
  function payment(id: string, amount: bigint, date = "2026-09-08") {
    sql.prepare("INSERT INTO payments VALUES (?,?,'c',?,'Cash',NULL,?,NULL,'2026-09-08')").run(randomUUID(), id, amount, date);
  }
  function expense(amount: bigint, category = "Office / Rent", date = "2026-09-08", tracking: string | null = null) {
    sql.prepare(`INSERT INTO expenses (id,category,description,amount,expense_date,tracking_number,created_at,updated_at) VALUES (?,?,'Test expense',?,?,?,'then','then')`)
      .run(randomUUID(), category, amount, date, tracking);
  }
  return { sql, db, queries, shipment, invoice, payment, expense };
}

test("finance dashboard dates: Philippine boundary, presets, one-sided, same-day and invalid ranges", () => {
  assert.equal(philippineToday(now), "2026-09-09");
  const range = (q: string, clock = now) => financeRange(new URL(`https://test/admin/finance?${q}`), clock);
  assert.deepEqual(range("preset=month"), { from: "2026-09-01", to: "2026-09-09" });
  assert.deepEqual(range("preset=last-month"), { from: "2026-08-01", to: "2026-08-31" });
  assert.deepEqual(range("preset=year"), { from: "2026-01-01", to: "2026-09-09" });
  assert.deepEqual(range("preset=all&from=2026-01-01"), all);
  assert.deepEqual(range("preset=last-month", new Date("2026-01-01T00:00:00Z")), { from: "2025-12-01", to: "2025-12-31" });
  assert.deepEqual(range("preset=last-month", new Date("2024-03-01T00:00:00Z")), { from: "2024-02-01", to: "2024-02-29" });
  assert.deepEqual(range("from=2026-09-08"), { from: "2026-09-08", to: "" });
  assert.deepEqual(range("to=2026-09-08"), { from: "", to: "2026-09-08" });
  assert.deepEqual(range("from=2026-09-08&to=2026-09-08"), { from: "2026-09-08", to: "2026-09-08" });
  for (const query of ["from=2026-09-09&to=2026-09-08", "from=2026-02-30", "preset=no", "from=bad", "to=2026-09-08&to=2026-09-09"])
    assert.throws(() => range(query));
});

test("finance dashboard empty page, presets and validation perform zero writes", async () => {
  const f = fixture();
  const changes = f.sql.prepare("SELECT total_changes() AS n").get()!.n;
  for (const q of ["", "preset=all", "preset=month", "preset=last-month", "preset=year", "from=2026-09-08", "to=2026-09-08", "from=2026-09-08&to=2026-09-08"]) {
    const response = await financeDashboard(f.db, new URL(`https://test/admin/finance/reports?${q}`), "Admin", now, true, "reports");
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store, private");
    const html = await response.text();
    assert.ok((html.match(/₱0.00/g) ?? []).length >= 9);
    assert.match(html, /<span[^>]*>\s*Shipments\s*<\/span>[\s\S]*?<strong>\s*0\s*<\/strong>/);
    for (const label of ["This Month", "Last Month", "This Year", "All Time", "Freight Margin", "Expenses"]) assert.ok(html.includes(label));
  }
  await assert.rejects(financeDashboard(f.db, new URL("https://test/admin/finance/reports?from=2026-09-09&to=2026-09-08"), "Admin", now, true, "reports"), /From Date/);
  // Money Today ignores date filters, so a bad range cannot break it.
  assert.equal((await financeDashboard(f.db, new URL("https://test/admin/finance?from=2026-09-09&to=2026-09-08"), "Admin", now)).status, 200);
  assert.equal(f.sql.prepare("SELECT total_changes() AS n").get()!.n, changes);
});

test("finance dashboard scenarios A B C: revenue/cash separation, AR and no duplicate freight expense", async () => {
  const f = fixture();
  const sid = f.shipment(BigInt(1000000), BigInt(700000));
  const id = f.invoice(BigInt(1000000), "2026-09-08", "Partial", BigInt(0), sid);
  f.payment(id, BigInt(400000));
  f.expense(BigInt(100000));
  f.expense(BigInt(700000), "Freight / Ni Hao Cost", "2026-09-08", sid);
  const before = f.sql.prepare("SELECT total_changes() AS n").get()!.n;
  const s = await readFinanceSummary(f.db, all, now);
  assert.equal(s.revenue, BigInt(1000000));
  assert.equal(s.received, BigInt(400000));
  assert.equal(s.receivable, BigInt(600000));
  assert.equal(s.costs, BigInt(700000));
  assert.equal(s.charges, BigInt(1000000));
  assert.equal(s.margin, BigInt(300000));
  assert.equal(s.operating, BigInt(100000));
  assert.equal(s.profit, BigInt(200000));
  assert.equal(s.shipments, BigInt(1));
  assert.equal(f.sql.prepare("SELECT total_changes() AS n").get()!.n, before);
});

test("finance overview tables, expense breakdown, actions and formulas use Phase 3A values", async () => {
  const f = fixture();
  const sid = f.shipment(BigInt(1000000), BigInt(700000));
  const id = f.invoice(BigInt(1000000), "2026-09-08", "Partial", BigInt(0), sid);
  f.payment(id, BigInt(400000));
  f.expense(BigInt(200000), "Marketing / Advertising");
  f.expense(BigInt(700000), "Freight / Ni Hao Cost", "2026-09-08", sid);
  f.expense(BigInt(300000), "Utilities", "2026-08-31");
  const before = await readFinanceSummary(f.db, { from: "2026-09-01", to: "2026-09-30" }, now);
  const changes = f.sql.prepare("SELECT total_changes() AS n").get()!.n;
  const html = await (await financeDashboard(f.db,
    new URL("https://test/admin/finance/reports?from=2026-09-01&to=2026-09-30"), "Admin", now, true, "reports")).text();
  assert.equal(f.sql.prepare("SELECT total_changes() AS n").get()!.n, changes);
  for (const heading of ["Finance Overview", "Shipping Performance",
    "Operating Expenses", "How the Numbers Are Calculated"]) {
    const pattern = heading
      .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
      .replace(/\s+/g, "\\s*");
    assert.match(html, new RegExp(`<h2>\\s*${pattern}\\s*<\\/h2>`));
  }
  assert.ok(html.includes("Reporting period:") && html.includes("September 1, 2026–September 30, 2026"));
  assert.ok((await (await financeDashboard(f.db, new URL("https://test/admin/finance"), "Admin", now)).text()).includes("Collections to Follow Up"));
  const expectedMetrics: [string, bigint][] = [["Revenue", before.revenue], ["Payments Received", before.received],
    ["Accounts Receivable", before.receivable], ["Ni Hao Freight Cost", before.costs],
    ["Freight Margin", before.margin], ["Operating Expenses", before.operating],
    ["Net Profit / Loss", before.profit]];
  for (const [label, value] of expectedMetrics) {
    assert.ok(html.includes(label));
    assert.ok(html.includes(financePesos(value)));
  }
  assert.ok(html.includes("Freight Charges") && html.includes(financePesos(before.charges)));
  assert.match(html, /href="\/admin\/finance\/expenses\?new=1"/);
  assert.match(html, />\s*\+ Add Expense\s*<\/a>/);
  assert.match(html, /href="\/admin\/finance\/expenses"/);
  assert.match(html, />\s*View Expenses\s*<\/a>/);
  assert.ok(html.includes("Marketing / Advertising") && html.includes("Ads, promotions"));
  assert.ok(!html.includes("Excluded from Operating Expense total"));
  assert.ok(!html.includes("<strong>Freight / Ni Hao Cost</strong>"));
  assert.ok(!html.includes("Utilities"), "out-of-range category is omitted");
  assert.equal((html.match(/Marketing \/ Advertising/g) ?? []).length, 1);
  for (const wording of ["Eligible Invoice Revenue", "Actual Payments Received",
    "Eligible Invoice Balance − Payments Applied", "KargoDoor Freight Charges − Ni Hao Freight Cost",
    "Business Expenses − Freight / Ni Hao Cost category", "Revenue − Cost of Sales − Operating Expenses",
    "Revenue and Payments Received are different", "This prevents double counting"]) assert.ok(html.includes(wording));
});

test("finance dashboard scenarios D E: marketing included; Draft and Void excluded", async () => {
  const f = fixture();
  f.expense(BigInt(200000), "Marketing / Advertising");
  f.invoice(BigInt(5000000), "2026-09-08", "Void");
  f.invoice(BigInt(5000000), "2026-09-08", "Draft");
  const s = await readFinanceSummary(f.db, all, now);
  assert.equal(s.revenue, BigInt(0));
  assert.equal(s.receivable, BigInt(0));
  assert.equal(s.operating, BigInt(200000));
  assert.equal(s.profit, BigInt(-200000));
  const html = await (await financeDashboard(f.db, new URL("https://test/admin/finance"), "Admin", now)).text();
  assert.ok(html.includes("-₱2,000.00"));
});

test("archived invoices and their payments are excluded from finance totals", async () => {
  const f = fixture();
  const archived = f.invoice(BigInt(500000), "2026-09-08", "Paid");
  const active = f.invoice(BigInt(200000), "2026-09-08", "Partial");
  f.payment(archived, BigInt(500000));
  f.payment(active, BigInt(100000));
  f.sql.prepare("UPDATE invoices SET archived_at='2026-09-09T00:00:00.000Z' WHERE id=?").run(archived);

  const summary = await readFinanceSummary(f.db, all, now);
  assert.equal(summary.revenue, BigInt(200000));
  assert.equal(summary.received, BigInt(100000));
  assert.equal(summary.receivable, BigInt(100000));
});

test("archived shipments are excluded from every freight finance calculation", async () => {
  const f = fixture();
  const archived = f.shipment(BigInt(5199500), BigInt(4100000));
  f.shipment(BigInt(100000), BigInt(70000));
  f.sql.prepare("UPDATE shipments SET archived_at='2026-09-09T00:00:00.000Z' WHERE id=?").run(archived);

  const summary = await readFinanceSummary(f.db, all, now);
  assert.equal(summary.charges, BigInt(100000));
  assert.equal(summary.costs, BigInt(70000));
  assert.equal(summary.margin, BigInt(30000));
  assert.equal(summary.shipments, BigInt(1));

  const detail = await (await finance(f.db, new URL("https://test/admin/finance?report=freight"), "Admin")).text();
  assert.ok(!detail.includes(archived));
});

test("finance dashboard invoice grand total includes delivery and other charge exactly once", async () => {
  const f = fixture();
  const id = f.invoice(BigInt(1050000), "2026-09-08", "Paid", BigInt(2500));
  f.sql.prepare("UPDATE invoices SET subtotal=1000000,delivery_charge=50000 WHERE id=?").run(id);
  // A Paid status without payment rows must not invent collections.
  const s = await readFinanceSummary(f.db, all, now);
  assert.equal(s.revenue, BigInt(1052500));
  assert.equal(s.received, BigInt(0));
  assert.equal(s.receivable, BigInt(1052500));
});

test("finance dashboard range boundaries and AR as-of cutoff ignore From Date", async () => {
  const f = fixture();
  const id = f.invoice(BigInt(1000000), "2026-08-31");
  f.payment(id, BigInt(400000), "2026-09-08");
  f.payment(id, BigInt(700000), "2026-09-10");
  f.expense(BigInt(10), "Old category", "2026-09-08");
  f.expense(BigInt(20), "Utilities", "2026-09-09");
  f.expense(BigInt(40), "Utilities", "2026-09-10");
  const same = await readFinanceSummary(f.db, { from: "2026-09-08", to: "2026-09-08" }, now);
  assert.equal(same.revenue, BigInt(0));
  assert.equal(same.received, BigInt(400000));
  assert.equal(same.receivable, BigInt(600000));
  assert.equal(same.operating, BigInt(10));
  const endOnly = await readFinanceSummary(f.db, { from: "", to: "2026-09-08" }, now);
  assert.equal(endOnly.revenue, BigInt(1000000));
  assert.equal(endOnly.receivable, same.receivable);
  const fromOnly = await readFinanceSummary(f.db, { from: "2026-09-09", to: "" }, now);
  assert.equal(fromOnly.operating, BigInt(60));
  assert.equal(fromOnly.receivable, BigInt(600000));
  const current = await readFinanceSummary(f.db, all, now);
  assert.equal(current.receivable, BigInt(600000), "All Time AR uses today's Philippine cutoff");
  assert.equal(current.received, BigInt(1100000), "All Time period metrics have no end cutoff");
  const later = await readFinanceSummary(f.db, { from: "2026-09-09", to: "2026-09-10" }, now);
  assert.equal(later.receivable, BigInt(0), "overpayments clamp per invoice");
  assert.equal(later.operating, BigInt(60));
});

test("finance dashboard freight source matches original, including missing/zero costs, loss and cancellation", async () => {
  const f = fixture();
  f.shipment(BigInt(100), null);
  f.shipment(BigInt(100), BigInt(0));
  f.shipment(BigInt(50), BigInt(100));
  f.shipment(BigInt(9000), BigInt(8000), "2026-09-08", "Cancelled");
  const s = await readFinanceSummary(f.db, all, now);
  const original = f.sql.prepare(marginSummarySql).get()!;
  assert.equal(s.costs, BigInt(String(original.costs)));
  assert.equal(s.margin, BigInt(String(original.margin)));
  assert.equal(s.shipments, BigInt(3));
  assert.equal(s.uncosted, BigInt(1));
  const html = await (await financeDashboard(f.db, new URL("https://test/admin/finance/reports"), "Admin", now, true, "reports")).text();
  assert.match(html, /have no Ni Hao cost/);
});

test("finance dashboard shipment receipt priority and Philippine creation-date fallback match report", async () => {
  const f = fixture();
  f.shipment(BigInt(1000), BigInt(700), null, "In Transit", "2026-09-08T16:00:00Z");
  f.shipment(BigInt(100), BigInt(70), "2026-09-08", "In Transit", "2026-09-08T16:00:00Z");
  const range = { from: "2026-09-09", to: "2026-09-09" };
  const s = await readFinanceSummary(f.db, range, now);
  assert.equal(s.shipments, BigInt(1));
  assert.equal(s.costs, BigInt(700));
  assert.equal(s.margin, BigInt(300));
  const html = await (await finance(f.db, new URL("https://test/admin/finance?report=freight&from=2026-09-09&to=2026-09-09"), "Admin")).text();
  assert.ok(html.includes("₱7.00") && html.includes("₱3.00"));
  assert.match(html, /name="report" value="freight"/);
});

test("finance dashboard large centavos and small fractions remain exact across SQL JSON boundary", async () => {
  const f = fixture();
  const huge = BigInt("9007199254740993");
  f.invoice(huge);
  f.invoice(BigInt(10));
  f.invoice(BigInt(20));
  f.shipment(huge, BigInt(1));
  const s = await readFinanceSummary(f.db, all, now);
  assert.equal(s.revenue, huge + BigInt(30));
  assert.equal(s.margin, huge - BigInt(1));
  // The costed shipment has no invoice yet, so its cost is not in profit.
  assert.equal(s.profit, huge + BigInt(30));
  assert.equal(financePesos(s.revenue), "₱90,071,992,547,410.23");
  assert.equal(financePesos(BigInt(-1)), "-₱0.01");
});

test("finance dashboard does not invent dates for legacy invoices and reports incomplete data", async () => {
  const f = fixture();
  f.invoice(BigInt(1000), null);
  f.expense(BigInt(100), "Utilities", "invalid");
  const s = await readFinanceSummary(f.db, all, now);
  assert.equal(s.undatedInvoices, 1);
  assert.equal(s.undatedExpenses, 1);
  assert.equal(s.revenue, BigInt(0));
  const html = await (await financeDashboard(f.db, new URL("https://test/admin/finance/reports"), "Admin", now, true, "reports")).text();
  assert.match(html, /lack valid issue dates/);
  assert.match(html, /may be incomplete/);
});

test("cost of sales follows the invoice date, and uninvoiced shipment costs stay out of profit", async () => {
  const f = fixture();
  const received = f.shipment(BigInt(500000), BigInt(300000), "2026-08-20");
  f.invoice(BigInt(500000), "2026-09-05", "Unpaid", BigInt(0), received);
  f.shipment(BigInt(900000), BigInt(600000), "2026-09-01");
  const september = await readFinanceSummary(f.db, { from: "2026-09-01", to: "2026-09-30" }, now);
  assert.equal(september.revenue, BigInt(500000));
  assert.equal(september.invoicedCosts, BigInt(300000));
  assert.equal(september.profit, BigInt(200000));
  const august = await readFinanceSummary(f.db, { from: "2026-08-01", to: "2026-08-31" }, now);
  assert.equal(august.costOfSales, BigInt(0));
  assert.equal(august.profit, BigInt(0));
});

test("Ni Hao expenses count unless tied to a shipment that already carries the cost", async () => {
  const f = fixture();
  const costed = f.shipment(BigInt(500000), BigInt(300000));
  f.expense(BigInt(300000), "Freight / Ni Hao Cost", "2026-09-08", costed);
  f.expense(BigInt(800000), "Freight / Ni Hao Cost", "2026-09-08");
  f.expense(BigInt(100000), "Freight / Ni Hao Cost", "2026-09-08", "NOT-A-SHIPMENT");
  const s = await readFinanceSummary(f.db, all, now);
  assert.equal(s.freightExpenses, BigInt(900000));
  assert.equal(s.linkedFreightExpenses, BigInt(300000));
  assert.equal(s.operating, BigInt(0));
  assert.equal(s.profit, BigInt(-900000));
});

test("cash on hand starts at the latest opening balance and counts only later money in and out", async () => {
  const f = fixture();
  f.sql.exec(readFileSync("migrations/admin/0011_finance_cash_entries.sql", "utf8"));
  const entry = (date: string, type: string, amount: number) => f.sql.prepare(`INSERT INTO finance_cash_entries
    (id,entry_date,entry_type,amount,notes,created_at,updated_at) VALUES (?,?,?,?,'n','t','t')`).run(randomUUID(), date, type, amount);
  f.expense(BigInt(500000), "Marketing / Advertising", "2026-08-15");
  entry("2026-08-20", "Owner Contribution", 100000);
  entry("2026-09-01", "Opening Cash Balance", 2500000);
  f.expense(BigInt(200000), "Utilities", "2026-09-05");
  entry("2026-09-06", "Owner Contribution", 300000);
  f.payment(f.invoice(BigInt(400000), "2026-09-02", "Partial"), BigInt(150000), "2026-09-07");
  f.expense(BigInt(999900), "Utilities", "2026-12-01");
  const s = await readFinanceSummary(f.db, { from: "2026-09-01", to: "2026-09-30" }, now);
  assert.equal(s.cash.openingDate, "2026-09-01");
  assert.equal(s.cash.opening, BigInt(2500000));
  assert.equal(s.cash.ownerAndOther, BigInt(300000));
  assert.equal(s.cash.collections, BigInt(150000));
  assert.equal(s.cash.expenses, BigInt(200000));
  assert.equal(s.cash.total, BigInt(2750000));
  assert.equal(s.profit, BigInt(400000 - 200000), "opening cash and owner funds are not revenue");
});

test("finance dashboard lists unbilled shipments, counts Draft invoices as unbilled and shows cash on hand", async () => {
  const f = fixture();
  const none = f.shipment(BigInt(2840500), null);
  const draft = f.shipment(BigInt(100000), BigInt(70000));
  f.invoice(BigInt(100000), null, "Draft", BigInt(0), draft);
  const billed = f.shipment(BigInt(50000), null);
  f.invoice(BigInt(50000), "2026-09-08", "Unpaid", BigInt(0), billed);
  f.shipment(BigInt(77700), null, "2026-09-08", "Cancelled");
  const html = await (await financeDashboard(f.db, new URL("https://test/admin/finance"), "Admin", now)).text();
  assert.match(html, /<h2>Shipments to Bill<\/h2>/);
  assert.ok(html.includes(financePesos(BigInt(2940500))), "unbilled total = no-invoice + draft shipments");
  assert.ok(html.includes(`shipment_id=${none}`));
  assert.ok(html.includes("Draft (not issued)"));
  assert.ok(!html.includes(financePesos(BigInt(77700))), "cancelled shipments are not unbilled");
  assert.match(html, /Cash on Hand/);
});

test("simple summary answers cash now, money coming in and expected profit without counting missing costs", async () => {
  const f = fixture();
  f.shipment(BigInt(342000), BigInt(280500));
  f.shipment(BigInt(2840500), null);
  f.invoice(BigInt(50000), "2026-09-08", "Unpaid");
  const html = await (await financeDashboard(f.db, new URL("https://test/admin/finance?preset=last-month"), "Admin", now)).text();
  assert.match(html, /<h2>Money Today<\/h2>/);
  assert.match(html, /href="\/admin\/finance">Money Today<\/a><a[^>]*href="\/admin\/finance\/ledger">/, "Money Today sits just above Money In & Out in the menu");
  const simple = html.slice(html.indexOf("<h2>Money Today</h2>"), html.indexOf("finance-todo-heading"));
  assert.ok(simple.includes(financePesos(BigInt(342000 + 2840500 + 50000))), "coming in = unbilled + receivable as of today");
  assert.ok(simple.includes(financePesos(BigInt(342000 - 280500))), "expected profit uses known costs only");
  assert.ok(simple.includes("1 shipment (₱28,405.00) has no Ni Hao cost yet"));
  assert.ok(simple.includes("Money going out") && simple.includes(financePesos(BigInt(280500))));
  f.expense(BigInt(280500), "Freight / Ni Hao Cost", "2026-09-08", String(f.sql.prepare("SELECT tracking_number FROM shipments WHERE nihao_cost = 280500").get()!.tracking_number));
  const paid = await (await financeDashboard(f.db, new URL("https://test/admin/finance"), "Admin", now)).text();
  const after = paid.slice(paid.indexOf("<h2>Money Today</h2>"), paid.indexOf("finance-todo-heading"));
  assert.match(after, /Money going out<\/span>\s*<strong>₱0\.00<\/strong>/, "a recorded Ni Hao expense is no longer owed");
});

test("overall profit after expenses adds expected profit to profit so far, after every expense", async () => {
  const f = fixture();
  f.shipment(BigInt(3522500), BigInt(3022000));
  f.expense(BigInt(973000), "Marketing / Advertising", "2026-09-15");
  const html = await (await financeDashboard(f.db, new URL("https://test/admin/finance?preset=last-month"), "Admin", now)).text();
  const simple = html.slice(html.indexOf("<h2>Money Today</h2>"), html.indexOf("finance-todo-heading"));
  assert.match(simple, /Overall profit after expenses/);
  assert.ok(simple.includes(`${financePesos(BigInt(-973000))} profit so far (after ${financePesos(BigInt(973000))} expenses)`), "all expenses count, whatever range is picked");
  assert.ok(simple.includes(financePesos(BigInt(500500 - 973000))));
  assert.match(simple, /not yet earned back what we have spent/);
  assert.match(simple, /class="finance-negative">-₱4,725\.00</, "its own card, in the warning color");
});

test("money going out shows how much of the Ni Hao cost is an estimate", async () => {
  const f = fixture();
  f.shipment(BigInt(342000), BigInt(280500));
  f.shipment(BigInt(2840500), BigInt(2000000));
  f.sql.exec("UPDATE shipments SET nihao_cost_source = CASE WHEN nihao_cost = 2000000 THEN 'estimate' ELSE 'actual' END");
  const html = await (await financeDashboard(f.db, new URL("https://test/admin/finance"), "Admin", now)).text();
  const simple = html.slice(html.indexOf("<h2>Money Today</h2>"), html.indexOf("finance-todo-heading"));
  assert.ok(simple.includes(financePesos(BigInt(2280500))), "estimates count toward money going out");
  assert.ok(simple.includes(`${financePesos(BigInt(280500))} is Ni Hao's actual quote and ${financePesos(BigInt(2000000))} is estimated from the Ni Hao rates.`));
});
