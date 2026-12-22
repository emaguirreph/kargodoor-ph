import type { D1Database } from "@cloudflare/workers-types";
import { freightSummary } from "./reports";
import {
  financeRange,
  inFinanceRange,
  philippineToday,
  validBusinessDate,
  type FinanceRange,
} from "./finance-dates";
import { readFinanceReport } from "./finance-report";
import { compactListCss } from "./compact-list";
import { esc, input, page } from "./ui";
import { readCashOnHand, readManualCashSummary } from "./finance-cash";
import { readLedger, walletBalances } from "./money-ledger";

type Invoice = {
  id: string;
  issued_at: string | null;
  total: string;
  other_charge: string;
  nihao_cost: string | null;
};

type Payment = {
  invoice_id: string;
  payment_date: string;
  amount: string;
};

type Expense = {
  expense_date: string;
  amount: string;
  category: string;
  linked_cost: number;
};

type UnbilledShipment = {
  id: string;
  tracking_number: string | null;
  full_name: string;
  status: string;
  amount: string;
  nihao_cost: string | null;
  draft_invoice_id: string | null;
};

const freightExpenseCategory = "Freight / Ni Hao Cost";

const zero = BigInt(0);

const expenseDescriptions: Record<string, string> = {
  "Freight / Ni Hao Cost": "Manual freight/backend cost reference.",
  "Local Delivery / Trucking":
    "Local delivery, trucking, hauling, or cargo transfer costs.",
  "Marketing / Advertising":
    "Ads, promotions, content, printing, sponsorships, and marketing.",
  "Salaries / Wages":
    "Employee or staff salaries, wages, and labor payments.",
  "Management / Administrative":
    "General management and administrative business costs.",
  "Office / Rent":
    "Office rent, workspace fees, and general office costs.",
  "Website / Technology":
    "Website, hosting, domains, software, online services, and technology.",
  "Permits / Government Fees":
    "Business permits, registrations, licenses, and government fees.",
  "Transportation / Fuel / Parking":
    "Fuel, tolls, parking, fares, and business transportation.",
  "Supplies / Packaging":
    "Office supplies, shipping materials, packaging, labels, and consumables.",
  "Professional Fees":
    "Accounting, legal, consulting, bookkeeping, and professional services.",
  Utilities:
    "Electricity, water, internet, telephone, and similar utilities.",
  "Bank / Payment Fees":
    "Bank and GCash transfer fees (UnionBank or GCash to Ni Hao, GCash to UnionBank), payment processing and transaction fees.",
  "Repairs / Maintenance":
    "Repairs, servicing, maintenance, and business-property upkeep.",
  "Meals / Representation":
    "Business meals, meetings, client entertainment, and representation.",
  Taxes:
    "Business taxes and tax-related operating expenses.",
  Miscellaneous:
    "Valid business expenses that do not fit another category.",
};

export function financePesos(centavos: bigint) {
  const absolute = centavos < zero ? -centavos : centavos;

  return `${centavos < zero ? "-" : ""}₱${(
    absolute / BigInt(100)
  ).toLocaleString("en-PH")}.${(absolute % BigInt(100))
    .toString()
    .padStart(2, "0")}`;
}

function metricTable(
  title: string,
  rows: [string, string, bigint | string][],
  emphasize = "",
) {
  return `<section>
    <h2>${esc(title)}</h2>

    <div class="table">
      <table>
        <thead>
          <tr>
            <th>Category</th>
            <th>Description</th>
            <th>Amount</th>
          </tr>
        </thead>

        <tbody>
          ${rows
            .map(
              ([label, description, amount]) => `
                <tr${
                  label === emphasize
                    ? ' class="finance-emphasis"'
                    : ""
                }>
                  <td>
                    <strong>${esc(label)}</strong>
                  </td>

                  <td class="muted">
                    ${esc(description)}
                  </td>

                  <td>
                    <strong>
                      ${esc(
                        typeof amount === "bigint"
                          ? financePesos(amount)
                          : amount,
                      )}
                    </strong>
                  </td>
                </tr>
              `,
            )
            .join("")}
        </tbody>
      </table>
    </div>
  </section>`;
}

function reportingPeriod(range: FinanceRange) {
  if (!range.from && !range.to) {
    return "All Time";
  }

  const display = (date: string) =>
    date
      ? new Intl.DateTimeFormat("en-PH", {
          timeZone: "Asia/Manila",
          year: "numeric",
          month: "long",
          day: "numeric",
        }).format(new Date(`${date}T00:00:00+08:00`))
      : "All dates";

  return `${display(range.from)}–${display(range.to)}`;
}

export async function readFinanceSummary(
  db: D1Database,
  range: FinanceRange,
  now = new Date(),
) {
  // Text crosses D1's JSON boundary exactly.
  // Billing grand total is total + other_charge;
  // total already includes delivery.
  // All subsequent money arithmetic uses BigInt centavos.
  // Cost of sales follows the invoice: a shipment's Ni Hao cost is
  // counted on the same date its invoice is counted as revenue.

  const [invoices, payments, expenses, freight] =
    await Promise.all([
      db
        .prepare(
          `SELECT
            i.id,
            i.issued_at,
            CAST(i.total AS TEXT) AS total,
            CAST(i.other_charge AS TEXT) AS other_charge,
            CAST(s.nihao_cost AS TEXT) AS nihao_cost
          FROM invoices i
          LEFT JOIN shipments s ON s.id = i.shipment_id
          WHERE i.status NOT IN ('Draft', 'Void')
            AND i.archived_at IS NULL`,
        )
        .all<Invoice>(),

      db
        .prepare(
          `SELECT
            invoice_id,
            payment_date,
            CAST(amount AS TEXT) AS amount
          FROM payments p
          JOIN invoices i ON i.id = p.invoice_id
          WHERE i.archived_at IS NULL`,
        )
        .all<Payment>(),

      // A Ni Hao expense tied to a shipment that already carries its
      // Ni Hao cost would count twice; every other one is a real cost.
      db
        .prepare(
          `SELECT
            e.expense_date,
            CAST(e.amount AS TEXT) AS amount,
            e.category,
            CASE WHEN e.category = ? AND EXISTS (
              SELECT 1 FROM shipments s
              WHERE s.tracking_number = e.tracking_number
                AND s.nihao_cost IS NOT NULL
                AND s.status != 'Cancelled'
                AND s.archived_at IS NULL
            ) THEN 1 ELSE 0 END AS linked_cost
          FROM expenses e`,
        )
        .bind(freightExpenseCategory)
        .all<Expense>(),

      freightSummary(db, range),
    ]);

  const asOf =
    range.to || philippineToday(now);

  let revenue = zero;
  let received = zero;
  let receivable = zero;
  let operating = zero;
  let invoicedCosts = zero;
  let freightExpenses = zero;
  let linkedFreightExpenses = zero;
  let uncostedInvoices = 0;

  let undatedInvoices = 0;
  let undatedPayments = 0;
  let undatedExpenses = 0;

  const applied = new Map<string, bigint>();

  for (const payment of payments.results) {
    if (!validBusinessDate(payment.payment_date)) {
      undatedPayments++;
      continue;
    }

    const amount = BigInt(payment.amount);

    if (inFinanceRange(payment.payment_date, range)) {
      received += amount;
    }

    if (payment.payment_date <= asOf) {
      applied.set(
        payment.invoice_id,
        (applied.get(payment.invoice_id) ?? zero) + amount,
      );
    }
  }

  for (const invoice of invoices.results) {
    const date = invoice.issued_at ?? "";

    if (!validBusinessDate(date)) {
      undatedInvoices++;
      continue;
    }

    const total =
      BigInt(invoice.total) +
      BigInt(invoice.other_charge);

    if (inFinanceRange(date, range)) {
      revenue += total;

      if (invoice.nihao_cost === null) {
        uncostedInvoices++;
      } else {
        invoicedCosts += BigInt(invoice.nihao_cost);
      }
    }

    if (date <= asOf) {
      const balance =
        total -
        (applied.get(invoice.id) ?? zero);

      if (balance > zero) {
        receivable += balance;
      }
    }
  }

  for (const expense of expenses.results) {
    if (!validBusinessDate(expense.expense_date)) {
      undatedExpenses++;
      continue;
    }

    const amount = BigInt(expense.amount);

    if (!inFinanceRange(expense.expense_date, range)) {
      continue;
    }

    if (expense.category !== freightExpenseCategory) {
      operating += amount;
    } else if (expense.linked_cost) {
      linkedFreightExpenses += amount;
    } else {
      freightExpenses += amount;
    }
  }

  const costs = BigInt(
    String(freight?.costs ?? "0"),
  );

  const charges = BigInt(
    String(freight?.charges ?? "0"),
  );

  const margin = BigInt(
    String(freight?.margin ?? "0"),
  );

  const shipments = BigInt(
    String(freight?.shipments ?? "0"),
  );

  const uncosted =
    shipments -
    BigInt(
      String(freight?.costed ?? "0"),
    );

  const manual = await readManualCashSummary(db, asOf);
  const costOfSales = invoicedCosts + freightExpenses;
  const cash = await readCashOnHand(db, asOf);
  // Cash on Hand also takes out what the owners paid from their own pockets,
  // so the money KargoDoor really has is UnionBank + GCash (Em, 2026-12-22).
  const { byWallet } = walletBalances((await readLedger(db, asOf)).rows);
  const bankMoney = BigInt(byWallet["kd-unionbank"] + byWallet["kd-gcash"]);
  const ownersBalance = BigInt(byWallet.cash);
  return {
    revenue,
    received,
    manualCash: manual.cash,
    bankMoney,
    ownersBalance,
    cash,
    receivable: receivable + manual.receivable,
    invoiceReceivable: receivable,
    manualReceivable: manual.receivable,
    charges,
    costs,
    margin,
    operating,
    invoicedCosts,
    freightExpenses,
    linkedFreightExpenses,
    costOfSales,
    uncostedInvoices,
    profit:
      revenue -
      costOfSales -
      operating,
    shipments,
    uncosted,
    asOf,
    undatedInvoices,
    undatedPayments,
    undatedExpenses,
  };
}

type SimpleSummary = Awaited<ReturnType<typeof readSimpleSummary>>;

/** Active shipments without an issued invoice, biggest first. */
/** Customers are billed only once the cargo is at the Malabon warehouse (Em, 2026-12-22). */
export const readyToBill = (shipment: { status: string }) => ["Malabon Warehouse", "Ready for Release", "Delivered"].includes(shipment.status);

export function readUnbilledShipments(db: D1Database) {
  return db
    .prepare(
      `SELECT
        s.id,
        s.tracking_number,
        c.full_name,
        s.status,
        CAST(s.shipping_charge + s.delivery_charge + s.additional_fee AS TEXT) AS amount,
        CAST(s.nihao_cost AS TEXT) AS nihao_cost,
        (
          SELECT i.id FROM invoices i
          WHERE i.shipment_id = s.id
            AND i.status = 'Draft'
            AND i.archived_at IS NULL
          LIMIT 1
        ) AS draft_invoice_id
      FROM shipments s
      JOIN customers c ON c.id = s.customer_id
      WHERE s.status != 'Cancelled'
        AND s.archived_at IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM invoices i
          WHERE i.shipment_id = s.id
            AND i.status NOT IN ('Draft', 'Void')
            AND i.archived_at IS NULL
        )
      ORDER BY s.shipping_charge + s.delivery_charge + s.additional_fee DESC, s.created_at ASC`,
    )
    .all<UnbilledShipment>();
}

/**
 * "Where the business stands today", whatever date range a page shows:
 * cash now, money still coming in and going out, and profit to date plus
 * the profit still to come from shipments not yet billed.
 */
export async function readSimpleSummary(db: D1Database, now = new Date()) {
  const allTime = await readFinanceSummary(db, { from: "", to: "" }, now);
  const unbilled = await readUnbilledShipments(db);

  const unbilledTotal = unbilled.results.reduce(
    (sum, row) => sum + BigInt(row.amount),
    zero,
  );

  // Expected profit covers only unbilled shipments whose Ni Hao cost is known;
  // the rest are counted separately so a missing cost never looks like profit.
  let expectedCharges = zero;
  let expectedCosts = zero;
  let uncostedCount = 0;
  let uncostedCharges = zero;
  for (const row of unbilled.results) {
    if (row.nihao_cost === null) {
      uncostedCount++;
      uncostedCharges += BigInt(row.amount);
    } else {
      expectedCharges += BigInt(row.amount);
      expectedCosts += BigInt(row.nihao_cost);
    }
  }
  const expectedProfit = expectedCharges - expectedCosts;
  // Profit so far (billed work minus its Ni Hao cost and every expense)
  // plus the profit still to come from shipments not yet billed.
  const overallProfit = allTime.profit + expectedProfit;
  const toCollect = allTime.receivable;
  const comingIn = unbilledTotal + toCollect;

  // Ni Hao is paid after the fact: a shipment's cost is still owed until a
  // Freight / Ni Hao Cost expense with its tracking number is recorded.
  const owed = await db
    .prepare(
      `SELECT
        CAST(COALESCE(SUM(s.nihao_cost), 0) AS TEXT) AS amount,
        CAST(COALESCE(SUM(CASE WHEN s.nihao_cost_source = 'estimate' THEN s.nihao_cost END), 0) AS TEXT) AS estimated,
        COUNT(s.nihao_cost) AS costed,
        COUNT(*) - COUNT(s.nihao_cost) AS uncosted
      FROM shipments s
      WHERE s.status != 'Cancelled'
        AND s.archived_at IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM expenses e
          WHERE e.category = ?
            AND e.tracking_number = s.tracking_number
        )`,
    )
    .bind(freightExpenseCategory)
    .first<{ amount: string; estimated: string; costed: number; uncosted: number }>();
  const goingOut = BigInt(owed?.amount ?? "0");
  const goingOutEstimated = BigInt(owed?.estimated ?? "0");
  const goingOutUnknown = Number(owed?.uncosted ?? 0);

  return {
    cash: allTime.bankMoney,
    ownersBalance: allTime.ownersBalance,
    allTimeProfit: allTime.profit,
    allTimeExpenses: allTime.operating,
    unbilled,
    unbilledTotal,
    toCollect,
    comingIn,
    goingOut,
    goingOutEstimated,
    goingOutUnknown,
    expectedCharges,
    expectedCosts,
    expectedProfit,
    uncostedCount,
    uncostedCharges,
    overallProfit,
  };
}

const signed = (amount: bigint) => `<strong class="${amount < zero ? "result-down" : "result-up"}">${esc(financePesos(amount))}</strong>`;

/** Top of the Money page: is KargoDoor earning or losing, and what is still to come (Em, 2026-12-22). */
export function resultSection(simple: SimpleSummary) {
  const {
    allTimeProfit, allTimeExpenses, unbilledTotal, toCollect, comingIn,
    goingOut, goingOutEstimated, goingOutUnknown, expectedCharges, expectedCosts,
    expectedProfit, uncostedCount, uncostedCharges, overallProfit,
  } = simple;
  const card = (label: string, amount: string, note: string) => `<div class="card"><span class="muted">${esc(label)}</span>${amount}<small>${note}</small></div>`;
  const plain = (amount: bigint) => `<strong>${esc(financePesos(amount))}</strong>`;
  const uncosted = uncostedCount
    ? ` <b class="result-warn">${esc(`${uncostedCount} shipment${uncostedCount === 1 ? "" : "s"} (${financePesos(uncostedCharges)}) ${uncostedCount === 1 ? "has" : "have"} no Ni Hao cost yet, so ${uncostedCount === 1 ? "its" : "their"} profit is not included.`)}</b>`
    : "";
  const unknown = goingOutUnknown
    ? ` <b class="result-warn">${esc(`${goingOutUnknown} shipment${goingOutUnknown === 1 ? " has" : "s have"} no Ni Hao cost yet, so the real amount is higher.`)}</b>`
    : "";
  const estimate = goingOutEstimated > zero
    ? ` ${esc(financePesos(goingOut - goingOutEstimated))} is Ni Hao's actual quote and ${esc(financePesos(goingOutEstimated))} is estimated from the Ni Hao rates.`
    : "";
  return `<section id="result"><h2>${allTimeProfit < zero ? "We are still negative" : "We are earning"}</h2>
    <div class="result-cards">
      ${card("Result so far", signed(allTimeProfit), `${esc(financePesos(allTimeProfit + allTimeExpenses))} earned on billed shipments − ${esc(financePesos(allTimeExpenses))} expenses, including startup costs.`)}
      ${card("After current shipments", signed(overallProfit), `Adds ${esc(financePesos(expectedProfit))} expected: ${esc(financePesos(expectedCharges))} charges − ${esc(financePesos(expectedCosts))} Ni Hao cost on shipments not yet billed.${uncosted}`)}
      ${card("Money coming in", plain(comingIn), `<a href="/admin/invoices#to-bill">${esc(financePesos(unbilledTotal))} not billed yet</a>, billed when it reaches Malabon + ${esc(financePesos(toCollect))} billed but not yet paid.`)}
      ${card("Money going out", plain(goingOut), `<a href="/admin/finance/expenses#nihao-to-pay">Ni Hao still to pay</a> on active shipments, after each customer pays.${estimate}${unknown}`)}
    </div>
    <p class="muted">Always as of now, all dates.</p>
    <style>.result-cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px}.result-cards strong{display:block;font-size:1.6rem;margin:4px 0;white-space:nowrap}.result-cards small{display:block;line-height:1.45}.result-cards .result-down{color:#b3261e}.result-cards .result-up{color:#1d6b3a}.result-warn{color:#8a5000}</style>
  </section>`;
}

export async function financeDashboard(
  db: D1Database,
  url: URL,
  user: string,
  now = new Date(),
  canWrite = true,
) {
  const basePath = "/admin/finance/reports";
  const range = financeRange(url, now);

  const summary =
    await readFinanceSummary(
      db,
      range,
      now,
    );

  const report =
    await readFinanceReport(
      db,
      url,
      now,
      summary,
    );
  const simple = await readSimpleSummary(db, now);
  const { unbilledTotal } = simple;

  const notices = [
    summary.uncostedInvoices
      ? `${summary.uncostedInvoices} invoices in this range are for shipments with no Ni Hao cost. Net Profit counts no freight cost for them until the cost is added to the shipment.`
      : "",

    summary.uncosted > zero
      ? `${summary.uncosted} shipments in this range have no Ni Hao cost. Freight Margin excludes them.`
      : "",

    summary.undatedInvoices
      ? `${summary.undatedInvoices} non-Draft/non-Void invoices lack valid issue dates and are excluded from Revenue and Accounts Receivable. These metrics may be incomplete.`
      : "",

    summary.undatedPayments
      ? `${summary.undatedPayments} payments lack valid payment dates and are excluded from collections and receivable deductions. These metrics may be incomplete.`
      : "",

    summary.undatedExpenses
      ? `${summary.undatedExpenses} operating expenses lack valid dates and are excluded. Operating Expenses and Net Profit may be incomplete.`
      : "",
  ].filter(Boolean);

  const freightLink =
    `/admin/finance?report=freight&${new URLSearchParams(
      range,
    )}`;

  const totalExpenses =
    summary.costOfSales + summary.operating;


  const summaryCards = `
    <section>
      <h2>Finance Overview</h2>

      <div class="cards finance-summary-cards">
        <div class="card">
          <span class="muted">Revenue</span>
          <strong>${esc(financePesos(summary.revenue))}</strong>
        </div>

        <div class="card">
          <span class="muted">Expenses</span>
          <strong>${esc(financePesos(totalExpenses))}</strong>
        </div>

        <div class="card">
          <span class="muted">Net Profit / Loss</span>
          <strong>${esc(financePesos(summary.profit))}</strong>
        </div>

        <div class="card">
          <span class="muted">UnionBank + GCash</span>
          <strong>${esc(financePesos(summary.bankMoney))}</strong>
        </div>

        <div class="card">
          <span class="muted">Cash Received</span>
          <strong>${esc(financePesos(summary.received))}</strong>
        </div>

        <div class="card">
          <span class="muted">Accounts Receivable</span>
          <strong>${esc(financePesos(summary.receivable))}</strong>
        </div>

        <div class="card">
          <span class="muted">Unbilled Shipments</span>
          <strong>${esc(financePesos(unbilledTotal))}</strong>
        </div>
      </div>

      <p class="muted">
        Expenses = Ni Hao cost of invoiced shipments + Ni Hao expenses not already on a shipment + Operating Expenses.
        UnionBank + GCash is as of ${esc(summary.asOf)}. Unbilled Shipments is as of today.
      </p>
    </section>
  `;

  const shipping: [
    string,
    string,
    bigint | string,
  ][] = [
    [
      "Freight Charges",
      "KargoDoor freight charges for eligible costed shipments in the selected period.",
      summary.charges,
    ],
    [
      "Ni Hao Freight Cost",
      "Backend freight cost for those eligible shipments.",
      summary.costs,
    ],
    [
      "Freight Margin",
      "KargoDoor freight charges less Ni Hao freight cost.",
      summary.margin,
    ],
    [
      "Shipments",
      "Qualifying non-cancelled shipments in the selected period.",
      summary.shipments.toString(),
    ],
  ];

  const shippingCards = `
    <section>
      <h2>Shipping Performance</h2>

      <div class="cards finance-shipping-cards">
        ${shipping
          .map(
            ([label, _description, value]) => `
              <div class="card">
                <span class="muted">${esc(label)}</span>
                <strong>${
                  typeof value === "string"
                    ? esc(value)
                    : esc(financePesos(value))
                }</strong>
              </div>
            `,
          )
          .join("")}
      </div>
    </section>
  `;

  const breakdown = `
    <div class="table">
      <table>
        <thead>
          <tr>
            <th>Category</th>
            <th>Description</th>
            <th>Amount</th>
            <th>% of Operating Expenses</th>
          </tr>
        </thead>

        <tbody>
          ${
            report.breakdown
              .map((row) => {
                const description =
                  expenseDescriptions[
                    row.category
                  ] ??
                  "Historical expense category.";

                return `
                  <tr>
                    <td>
                      <strong>
                        ${esc(row.category)}
                      </strong>
                    </td>

                    <td class="muted">
                      ${esc(description)}
                    </td>

                    <td>
                      <strong>
                        ${esc(
                          financePesos(
                            row.amount,
                          ),
                        )}
                      </strong>
                    </td>

                    <td>
                      ${esc(row.percent)}
                    </td>
                  </tr>
                `;
              })
              .join("") ||
            `<tr>
              <td
                colspan="4"
                class="muted"
              >
                No operating expense categories have amounts in this reporting period.
              </td>
            </tr>`
          }
        </tbody>
      </table>
    </div>
  `;

  const comparison =
    report.comparison.length
      ? `
        <div class="table">
          <table>
            <thead>
              <tr>
                <th>Metric</th>
                <th>Current</th>
                <th>Previous</th>
                <th>Difference</th>
                <th>% Change</th>
              </tr>
            </thead>

            <tbody>
              ${report.comparison
                .map(
                  (row) => `
                    <tr>
                      <td>
                        <strong>
                          ${esc(row.label)}
                        </strong>
                      </td>

                      <td>
                        ${esc(
                          financePesos(
                            row.current,
                          ),
                        )}
                      </td>

                      <td>
                        ${esc(
                          financePesos(
                            row.previous,
                          ),
                        )}
                      </td>

                      <td>
                        ${esc(
                          financePesos(
                            row.difference,
                          ),
                        )}
                      </td>

                      <td>
                        ${esc(
                          row.percentChange,
                        )}
                      </td>
                    </tr>
                  `,
                )
                .join("")}
            </tbody>
          </table>
        </div>
      `
      : `<p class="muted">
          Previous-period comparison is available for date presets and ranges with both From and To dates.
        </p>`;

  const monthly = `
    <div class="table finance-wide">
      <table class="finance-monthly">
        <thead>
          <tr>
            <th>Month</th>
            <th class="finance-number">Revenue</th>
            <th class="finance-number">Cash Received</th>
            <th class="finance-number">Expenses</th>
            <th class="finance-number">Net Profit / Loss</th>
            <th class="finance-number">Freight Margin</th>
          </tr>
        </thead>

        <tbody>
          ${report.monthly
            .map(
              (row) => `
                <tr>
                  <td>
                    <strong>${esc(row.label)}</strong>
                  </td>

                  <td class="finance-number">
                    ${esc(financePesos(row.revenue))}
                  </td>

                  <td class="finance-number">
                    ${esc(financePesos(row.received))}
                  </td>

                  <td class="finance-number">
                    ${esc(
                      financePesos(
                        row.costOfSales + row.operating,
                      ),
                    )}
                  </td>

                  <td class="finance-number">
                    ${esc(financePesos(row.profit))}
                  </td>

                  <td class="finance-number">
                    ${esc(financePesos(row.margin))}
                  </td>
                </tr>
              `,
            )
            .join("")}
        </tbody>
      </table>
    </div>
  `;

  const exportLink =
    `/admin/finance/export?${new URLSearchParams(
      range,
    )}`;

  // Every download in one place (Em, 2026-12-22): the CPA's first, then the plain lists that were on Import / Export.
  const csv = (label: string, href: string) => `<a class="button" href="${esc(href)}">${label}</a>`;
  const listCsv = (label: string, name: string) => csv(label, `/admin/import-export?download=${name}`);
  const downloads = `
    <section id="downloads">
      <h2>Downloads</h2>
      <p class="muted">CSV files open in Excel, Numbers or Google Sheets. Finance Summary uses the dates above; the others list everything.</p>
      ${canWrite ? `<div class="download-row"><strong>For your CPA</strong><div class="actions">
        ${csv("Finance Summary (this period)", exportLink)}${csv("Shipments Ledger (KD + Ni Hao)", "/admin/finance/export?ledger=shipments")}${listCsv("Sales: Invoices &amp; Payments", "invoices")}${listCsv("Expenses", "expenses")}${listCsv("Money In (not sales)", "cash-and-credits")}
      </div></div>
      <div class="download-row"><strong>Lists</strong><div class="actions">
        ${listCsv("Customers", "customers")}${listCsv("Shipments", "shipments")}${listCsv("Rates &amp; Pricing", "rates-and-pricing")}${listCsv("Ni Hao Rates", "nihao-rates")}
      </div></div>
      <div class="download-row"><strong>Blank templates</strong><div class="actions">
        ${listCsv("Customer template", "customer-template")}${listCsv("Shipment template", "shipment-template")}
      </div></div>` : '<p class="muted">Downloads are for the owner and admins.</p>'}
      <p class="muted">BIR books (sales book, expense book, quarterly tax worksheet) will be added here once your CPA confirms the tax type.</p>
    </section>
  `;

  // Flat transfer fee inside every shipping fee (collected) vs bank / GCash fees actually paid.
  const inRange = (column: string) => `(? = '' OR ${column} >= ?) AND (? = '' OR ${column} <= ?)`;
  const transferCollected = await db.prepare(`SELECT CAST(COALESCE(SUM(s.transfer_fee_collected), 0) AS TEXT) AS amount
      FROM invoices i JOIN shipments s ON s.id = i.shipment_id
      WHERE i.status NOT IN ('Draft', 'Void') AND i.archived_at IS NULL AND ${inRange("i.issued_at")}`)
    .bind(range.from, range.from, range.to, range.to).first<{ amount: string }>();
  const transferPaid = await db.prepare(`SELECT CAST(COALESCE(SUM(amount), 0) AS TEXT) AS amount
      FROM expenses WHERE category = 'Bank / Payment Fees' AND ${inRange("expense_date")}`)
    .bind(range.from, range.from, range.to, range.to).first<{ amount: string }>();
  const collectedFees = BigInt(transferCollected?.amount ?? "0");
  const paidFees = BigInt(transferPaid?.amount ?? "0");
  const transferSection = `
    <section>
      <h2>Transfer fees</h2>
      <p class="muted">Every admin quote and shipment fee includes a ₱30 transfer fee (the public website calculator does not). Customers see one shipping fee; this is the internal split.</p>
      <div class="cards">
        <div class="card"><span class="muted">Collected (invoiced shipments)</span><strong>${esc(financePesos(collectedFees))}</strong></div>
        <div class="card"><span class="muted">Paid (Bank / Payment Fees)</span><strong>${esc(financePesos(paidFees))}</strong></div>
        <div class="card"><span class="muted">Left over</span><strong>${esc(financePesos(collectedFees - paidFees))}</strong></div>
      </div>
    </section>
  `;

  return page(
    "Reports & BIR",
    `${compactListCss}<div class="compact-list finance-report">
      <section>
        <form
          action="${basePath}"
          method="get"
          class="search"
        >
          ${input(
            "from",
            "From Date",
            range,
            "date",
          )}

          ${input(
            "to",
            "To Date",
            range,
            "date",
          )}

          <button type="submit">
            Apply
          </button>
        </form>

        <div class="actions">
          <a href="${basePath}?preset=month">
            This Month
          </a>

          <a href="${basePath}?preset=last-month">
            Last Month
          </a>

          <a href="${basePath}?preset=year">
            This Year
          </a>

          <a href="${basePath}">
            All Time
          </a>
        </div>
      </section>

      <p class="muted">
        <strong>Reporting period:</strong>
        ${esc(reportingPeriod(range))}.
        Dates follow Philippine business time.
      </p>

      ${notices
        .map(
          (notice) =>
            `<p
              class="notice"
              role="status"
            >
              ${esc(notice)}
            </p>`,
        )
        .join("")}

      ${summaryCards}

      <div class="finance-pair">${shippingCards}${transferSection}</div>

      <section>
        <div class="actions">
          <h2>Monthly Summary</h2>
        </div>

        ${monthly}
      </section>

      ${downloads}

      <section>
        <div class="actions">
          <h2>Operating Expenses</h2>

          ${
            canWrite
              ? `<a
                  class="button"
                  href="/admin/finance/expenses?new=1"
                >
                  + Add Expense
                </a>`
              : ""
          }

          <a href="/admin/finance/expenses">
            View Expenses
          </a>
        </div>

        <p>
          <strong>
            Total Operating Expenses:
            ${esc(
              financePesos(
                summary.operating,
              ),
            )}
          </strong>
        </p>

        ${
          summary.operating > zero
            ? breakdown
            : `<p class="muted">
                No operating expenses recorded in this reporting period.
              </p>`
        }
      </section>

      ${
        report.comparison.length
          ? `<section>
              <h2>Period Comparison</h2>
              ${comparison}
            </section>`
          : `<p class="muted">
              Period comparison is available when a complete date range or preset is selected.
            </p>`
      }


      <section>
        <details><summary>How the Numbers Are Calculated</summary>

        <div class="table">
          <table>
            <tbody>
              <tr>
                <td>
                  <strong>Revenue</strong>
                </td>
                <td class="muted">
                  Eligible Invoice Revenue
                </td>
              </tr>

              <tr>
                <td>
                  <strong>
                    Payments Received
                  </strong>
                </td>
                <td class="muted">
                  Actual Payments Received
                </td>
              </tr>

              <tr>
                <td>
                  <strong>
                    Accounts Receivable
                  </strong>
                </td>
                <td class="muted">
                  Eligible Invoice Balance − Payments Applied (as of reporting end date)
                </td>
              </tr>

              <tr>
                <td>
                  <strong>
                    Freight Margin
                  </strong>
                </td>
                <td class="muted">
                  KargoDoor Freight Charges − Ni Hao Freight Cost
                </td>
              </tr>

              <tr>
                <td>
                  <strong>
                    Operating Expenses
                  </strong>
                </td>
                <td class="muted">
                  Business Expenses − Freight / Ni Hao Cost category
                </td>
              </tr>

              <tr>
                <td>
                  <strong>
                    Net Profit
                  </strong>
                </td>
                <td class="muted">
                  Revenue − Cost of Sales − Operating Expenses
                </td>
              </tr>

              <tr>
                <td>
                  <strong>
                    Cost of Sales
                  </strong>
                </td>
                <td class="muted">
                  Ni Hao cost of shipments whose invoices are in Revenue (same date as the invoice) + Freight / Ni Hao Cost expenses not tied to a costed shipment
                </td>
              </tr>

              <tr>
                <td>
                  <strong>UnionBank + GCash</strong>
                </td>
                <td class="muted">
                  Opening cash + payments received − costs paid from UnionBank or GCash. Costs the owners paid themselves are not taken out; they are what KargoDoor owes the owners.
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <p class="muted">
          Revenue and Payments Received are different:
          Revenue represents eligible invoiced earnings,
          while Payments Received represents actual cash collected.
        </p>

        <p class="muted">
          A Freight / Ni Hao Cost expense is left out of profit only when its tracking number
          matches a shipment that already has its Ni Hao cost recorded. This prevents double counting.
          Any other Ni Hao expense, like a lump-sum payment, counts as Cost of Sales.
        </p>
        </details>
      </section>

      <p class="muted">
        Freight metrics use warehouse receipt date,
        or Philippine creation date when receipt date is absent.
        Cancelled shipments are excluded.
      </p>

      <div class="actions">
        <a href="${esc(freightLink)}">
          Freight Margin
        </a>

        <a href="/admin/finance/expenses">
          Expenses
        </a>
      </div>

      <style>
        .finance-emphasis td {
          border-top: 2px solid #154876;
          border-bottom: 2px solid #154876;
        }

        .finance-emphasis strong {
          font-size: 1.08rem;
        }

        .finance-summary-cards {
          grid-template-columns: repeat(4, minmax(0, 1fr));
        }

        .finance-summary-cards .card strong,
        .finance-shipping-cards .card strong {
          white-space: nowrap;
          font-size: 1.2rem;
        }

        .finance-shipping-cards {
          grid-template-columns: repeat(4, minmax(0, 1fr));
        }

        .finance-wide {
          overflow-x: auto;
        }

        .finance-pair {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 12px;
        }

        .finance-pair > section {
          margin: 0;
          padding: 12px 16px;
        }

        .finance-pair .cards {
          grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
        }

        .finance-report .download-row {
          display: grid;
          grid-template-columns: 130px minmax(0, 1fr);
          gap: 8px;
          align-items: center;
          margin-top: 8px;
        }

        .finance-report summary {
          cursor: pointer;
          font-weight: 700;
          color: #0753ad;
        }

        .finance-report .search {
          max-width: 640px;
        }

        @media(max-width:1100px) {
          .finance-pair,
          .finance-report .download-row {
            grid-template-columns: minmax(0, 1fr);
          }
        }

        .finance-monthly {
          min-width: 780px;
        }

        .finance-monthly th.finance-number {
          font-family: inherit;
          font-size: .88rem;
        }

        .finance-number {
          text-align: right;
          white-space: nowrap;
          font-variant-numeric: tabular-nums;
        }

        @media(max-width:760px) {
          .finance-report .cards {
            grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
            gap: 8px;
          }

          .finance-report .cards .card {
            margin: 0;
            padding: 8px 10px;
          }
        }

      </style></div>
    `,
    user,
    200,
    {},
    canWrite,
  );
}
