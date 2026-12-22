import { financeRange, manilaDateTime, philippineToday, shipmentBusinessDateSql, type FinanceRange } from "./finance-dates";
import type { D1Database } from "@cloudflare/workers-types";
import { AdminError, type AdminUser } from "./security";
import { randomUUID } from "node:crypto";
import type { RecordData } from "./validation";
import { compactListCss } from "./compact-list";
import { page, esc, pesos, hidden } from "./ui";

export const marginSummarySql = `SELECT
 COUNT(*) AS shipments,
 COUNT(nihao_cost) AS costed,
 COALESCE(SUM(CASE WHEN nihao_cost IS NOT NULL THEN shipping_charge+additional_fee ELSE 0 END),0) AS charges,
 COALESCE(SUM(nihao_cost),0) AS costs,
 COALESCE(SUM(CASE WHEN nihao_cost IS NOT NULL THEN shipping_charge+additional_fee-nihao_cost ELSE 0 END),0) AS margin
FROM shipments WHERE status != 'Cancelled' AND archived_at IS NULL`;

// Reuse the original aggregate unchanged; add only a bound business-date restriction.
export async function freightSummary(db: D1Database, range: FinanceRange) {
  return await db
    .prepare(
      `SELECT CAST(shipments AS TEXT) AS shipments, CAST(costed AS TEXT) AS costed,
      CAST(charges AS TEXT) AS charges, CAST(costs AS TEXT) AS costs, CAST(margin AS TEXT) AS margin
      FROM (${marginSummarySql} AND (? = '' OR ${shipmentBusinessDateSql} >= ?)
        AND (? = '' OR ${shipmentBusinessDateSql} <= ?))`,
    )
    .bind(range.from, range.from, range.to, range.to)
    .first<RecordData>();
}

const cards = (items: [string, unknown][]) =>
  `<div class="cards">${items
    .map(
      ([label, value]) =>
        `<div class="card">${esc(label)}<strong>${esc(value)}</strong></div>`,
    )
    .join("")}</div>`;

function pager(url: URL, number: number, more: boolean) {
  const link = (n: number) => {
    const params = new URLSearchParams(url.searchParams);
    params.set("page", String(n));
    return `${url.pathname}?${esc(params.toString())}`;
  };

  return `<div class="actions">${
    number > 1 ? `<a href="${link(number - 1)}">Previous</a>` : ""
  }<span>Page ${number}</span>${
    more ? `<a href="${link(number + 1)}">Next</a>` : ""
  }</div>`;
}

function filters(url: URL) {
  const q = (url.searchParams.get("q") ?? "").trim();
  const number = Number(url.searchParams.get("page") ?? 1);

  if (
    q.length > 160 ||
    !Number.isSafeInteger(number) ||
    number < 1 ||
    number > 100000
  ) {
    throw new AdminError("Invalid search or page.");
  }

  return {
    q,
    number,
    offset: (number - 1) * 25,
  };
}

// What each record type is called and where it opens; the long saved id is never shown (Em, 2026-12-22).
const recordTypes: Record<string, [name: string, href: string]> = {
  customers: ["Customer", "/admin/customers?id="],
  shipments: ["Shipment", "/admin/shipments?id="],
  invoices: ["Invoice", "/admin/invoices?id="],
  leads: ["Lead", "/admin/leads?id="],
  quotations: ["Quotation", "/admin/quotations?id="],
  bookings: ["Booking", "/admin/bookings?id="],
  customer_signups: ["Sign-up", "/admin/customers?signup="],
  expenses: ["Expense", "/admin/finance/expenses?edit="],
  payments: ["Payment", ""],
  fb_posts: ["FB post", ""],
};
const longId = /^[\da-f]{8}-[\da-f-]{27}$/i;
const recordLink = (type: unknown, id: unknown, label: unknown) => {
  const [name, href] = recordTypes[String(type)] ?? [String(type).replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase()), ""];
  const known = label && !longId.test(String(label)) ? String(label) : "";
  // Only records that still exist have a label, so a deleted one gets no dead link.
  return known && href ? `<a href="${href}${encodeURIComponent(String(id))}">${esc(known)}</a>` : esc(known || name);
};
const recordTypeName = (type: unknown) => recordTypes[String(type)]?.[0] ?? "";

type DashboardUser = Pick<
  AdminUser,
  "id" | "name" | "email" | "role"
>;

export async function saveStaffFollowUp(
  db: D1Database,
  note: string,
  user: DashboardUser,
) {
  if (note.length > 4000) {
    throw new AdminError(
      "Follow-up note must be 4,000 characters or fewer.",
    );
  }

  const existing = await db
    .prepare("SELECT note FROM staff_follow_up WHERE id = 1")
    .first<RecordData>();

  const now = new Date().toISOString();

  await db.batch([
    db
      .prepare(
        `INSERT INTO staff_follow_up (id,note,updated_by_admin_user_id,created_at,updated_at)
        VALUES (1,?,?,?,?) ON CONFLICT(id) DO UPDATE SET note=excluded.note,
        updated_by_admin_user_id=excluded.updated_by_admin_user_id,updated_at=excluded.updated_at`,
      )
      .bind(note, user.id, now, now),

    db
      .prepare(
        `INSERT INTO activity_log (id,admin_user_id,action,entity_type,entity_id,old_value,new_value,notes,created_at)
        VALUES (?,?,?,?,?,?,?,?,?)`,
      )
      .bind(
        randomUUID(),
        user.id,
        existing ? "update" : "create",
        "staff_follow_up",
        "1",
        existing ? JSON.stringify({ note: existing.note }) : null,
        JSON.stringify({ note }),
        null,
        now,
      ),
  ]);
}

/**
 * Everything the Dashboard's Needs Attention lists (Em, 2026-11-04: all
 * to-do lists live on the Dashboard). Also used
 * for the red number next to Dashboard in the menu.
 */
export async function readAttention(db: D1Database) {
  const today = philippineToday();
  const summary = await db
    .prepare(
      `SELECT
      (SELECT COUNT(*) FROM shipments WHERE status NOT IN ('Delivered','Cancelled') AND archived_at IS NULL) AS active`,
    )
    .first<RecordData>();

  // Issued invoices past their due date that the customer has not fully paid.
  // Not-yet-due invoices are just waiting, so they stay off the Dashboard
  // (Em, 2026-12-02: Needs Attention shows only what someone must act on).
  const { results: unpaidInvoices } = await db
    .prepare(
      `SELECT * FROM (
        SELECT
          i.id, i.invoice_number, i.due_at, c.full_name,
          i.total + i.other_charge - COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.invoice_id = i.id), 0) AS balance
        FROM invoices i
        LEFT JOIN customers c ON c.id = i.customer_id
        WHERE i.status NOT IN ('Draft','Void')
          AND i.archived_at IS NULL
      )
      WHERE balance > 0
      ORDER BY due_at IS NULL, due_at, invoice_number`,
    )
    .all<{ id: string; invoice_number: string; due_at: string | null; full_name: string | null; balance: number }>();
  const collections = unpaidInvoices.filter((row) => row.due_at && row.due_at < today);
  const unpaid = {
    n: collections.length,
    amount: String(collections.reduce((sum, row) => sum + BigInt(Math.round(Number(row.balance))), BigInt(0))),
  };

  const { readSimpleSummary } = await import("./finance-summary");
  const { readNiHaoDue } = await import("./to-do-lists");
  const { niHaoExpenseCategory } = await import("./nihao-payment");
  const { readReferralsToPay } = await import("./partner-split");
  const simple = await readSimpleSummary(db);

  const niHaoDue = (await readNiHaoDue(db)).filter((row) => row.customer_paid);

  const referrals = await readReferralsToPay(db);
  const { readDueFollowups } = await import("./lead-followups");
  const followups = await readDueFollowups(db);
  // Only things waiting on us to act. New leads already have their own red
  // number next to Leads, and shipments at Malabon show in the Shipments
  // pipeline below, so they are not counted here.
  const { readyToBill } = await import("./finance-summary");
  const toBill = simple.unbilled.results.filter(readyToBill);
  const total = toBill.length + collections.length + niHaoDue.length + referrals.length + followups.length;
  return { today, summary, unpaid, collections, simple, toBill, niHaoDue, referrals, followups, total, niHaoExpenseCategory };
}

export async function dashboard(
  db: D1Database,
  user: DashboardUser,
  csrf: string,
  canWrite = true,
  referralCsrf = "",
  referralPaid = false,
  meetingSaved = "",
) {
  const { today, summary, unpaid, collections, simple, toBill, niHaoDue, referrals, followups, niHaoExpenseCategory } = await readAttention(db);
  void today;
  const { financePesos } = await import("./finance-summary");
  const { referralPayForm, nth } = await import("./partner-split");

  const statusCounts = new Map(
    (
      await db
        .prepare(
          `SELECT status, COUNT(*) AS n FROM shipments
          WHERE archived_at IS NULL AND status != 'Cancelled'
          GROUP BY status`,
        )
        .all<{ status: string; n: number }>()
    ).results.map((row) => [row.status, Number(row.n)]),
  );


  // Recently updated shipments with where the money stands on each, like the shipment page.
  const recent = (
    await db
      .prepare(
        `SELECT s.id,s.tracking_number,c.full_name,s.status,
          (SELECT i.total + i.other_charge FROM invoices i
            WHERE i.shipment_id=s.id AND i.status != 'Void' AND i.archived_at IS NULL
            ORDER BY i.created_at DESC LIMIT 1) AS invoice_total,
          (SELECT i.status FROM invoices i
            WHERE i.shipment_id=s.id AND i.status != 'Void' AND i.archived_at IS NULL
            ORDER BY i.created_at DESC LIMIT 1) AS invoice_status,
          (SELECT COALESCE(SUM(p.amount),0) FROM payments p JOIN invoices i ON i.id=p.invoice_id
            WHERE i.shipment_id=s.id AND i.status != 'Void' AND i.archived_at IS NULL) AS customer_paid,
          EXISTS (SELECT 1 FROM expenses e WHERE e.category=? AND s.tracking_number IS NOT NULL
            AND e.tracking_number = s.tracking_number COLLATE NOCASE) AS nihao_paid
        FROM shipments s
        JOIN customers c ON c.id=s.customer_id
        WHERE s.archived_at IS NULL
        ORDER BY s.updated_at DESC,s.id
        LIMIT 6`,
      )
      .bind(niHaoExpenseCategory)
      .all<RecordData>()
  ).results;

  // Meetings replaced the single Team note (Em, 2026-12-02). The old note was copied
  // into a topic by migration 0051; the staff_follow_up table is kept untouched.
  const { readMeetings, meetingsPanel, MEETINGS_CSS } = await import("./meetings");
  // Until migration 0051 is applied the tables don't exist: show a notice instead of breaking the Dashboard.
  const meetings = await readMeetings(db).catch((error: unknown) => {
    if (/no such table/i.test(String((error as Error)?.message ?? error))) return null;
    throw error;
  });

  const pill = (tone: string, text: string) =>
    `<span class="k-pill" data-k="${tone}">${esc(text)}</span>`;
  const customerPaidPill = (row: RecordData) => {
    const total = Number(row.invoice_total ?? 0);
    const paid = Number(row.customer_paid ?? 0);
    if (row.invoice_status === "Paid" || (total > 0 && paid >= total)) return pill("green", "Paid");
    if (paid > 0) return pill("orange", "Partly paid");
    return pill("amber", "Not paid");
  };

  const count = (value: unknown) => Number(value ?? 0);
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const statusLink = (status: string) =>
    `/admin/shipments?status=${encodeURIComponent(status)}`;


  const row = (cells: string[]) => `<tr>${cells.map((cell) => `<td>${cell}</td>`).join("")}</tr>`;
  const table = (rows: string[]) => `<div class="table"><table class="attention-table"><tbody>${rows.join("")}</tbody></table></div>`;
  const shipmentLink = (id: string, tracking: string | null) => `<a href="/admin/shipments?id=${encodeURIComponent(id)}">${esc(tracking || "No tracking yet")}</a>`;
  const go = (href: string, label: string) => `<a class="attention-act" href="${esc(href)}">${esc(label)}</a>`;
  const niHaoTotal = niHaoDue.reduce((sum, item) => sum + BigInt(item.nihao_cost ?? "0"), BigInt(0));
  const referralTotal = referrals.reduce((sum, item) => sum + item.commission, 0);

  const allDrafted = toBill.every((item) => item.draft_invoice_id);

  type Attention = { show: boolean; n: number; label: string; amount?: string; detail: string; href: string; warn?: boolean; rows?: string; id: string };
  const attention: Attention[] = [
    {
      show: toBill.length > 0,
      n: toBill.length,
      id: "attention-bill",
      label: `Send ${plural(toBill.length, "shipment bill", "shipment bills")}`,
      amount: financePesos(toBill.reduce((sum, item) => sum + BigInt(item.amount), BigInt(0))),
      detail: allDrafted ? "At Malabon. Draft invoices ready, check and send." : "At Malabon, not billed yet.",
      href: "/admin/invoices#to-bill",
      rows: table(toBill.map((item) => row([
        shipmentLink(String(item.id), item.tracking_number ? String(item.tracking_number) : null),
        esc(item.full_name),
        `<span class="finance-number">${esc(financePesos(BigInt(String(item.amount ?? "0"))))}</span>`,
        item.draft_invoice_id
          ? go(`/admin/invoices?id=${encodeURIComponent(String(item.draft_invoice_id))}`, "Issue invoice")
          : canWrite ? go(`/admin/invoices?new=1&shipment_id=${encodeURIComponent(String(item.id))}`, "Create invoice") : "",
      ]))),
    },
    {
      show: collections.length > 0,
      n: collections.length,
      id: "attention-collections",
      label: `${plural(collections.length, "invoice", "invoices")} past due`,
      amount: financePesos(BigInt(unpaid.amount)),
      detail: "Follow up with the customer.",
      warn: true,
      href: "/admin/invoices",
      rows: table(collections.map((item) => row([
        `<a href="/admin/invoices?id=${encodeURIComponent(item.id)}">${esc(item.invoice_number)}</a>`,
        esc(item.full_name || "—"),
        esc(item.due_at ? `Due ${item.due_at}` : "No due date"),
        `<span class="finance-number">${esc(financePesos(BigInt(Math.round(Number(item.balance)))))}</span>`,
        go(`/admin/invoices?id=${encodeURIComponent(item.id)}`, "Record payment"),
      ]))),
    },
    {
      show: niHaoDue.length > 0,
      n: niHaoDue.length,
      id: "attention-nihao",
      label: "Pay Ni Hao",
      amount: financePesos(niHaoTotal),
      detail: "The customer has paid you. After you pay Ni Hao, tap Mark Ni Hao paid.",
      warn: true,
      href: "/admin/finance/expenses#nihao-to-pay",
      rows: table(niHaoDue.map((item) => row([
        shipmentLink(item.id, item.tracking_number),
        esc(item.full_name),
        item.nihao_cost === null ? '<span class="muted">Not entered</span>' : `<span class="finance-number">${esc(financePesos(BigInt(item.nihao_cost)))}</span>${item.nihao_cost_source === "estimate" ? ' <span class="muted">(estimate)</span>' : ""}`,
        go(`/admin/shipments?id=${encodeURIComponent(item.id)}${canWrite ? "&edit=1#nihao-payment" : ""}`, canWrite ? "Mark Ni Hao paid" : "View"),
      ]))),
    },
    {
      show: referrals.length > 0,
      n: referrals.length,
      id: "attention-referrals",
      label: "Pay referrals",
      amount: pesos(referralTotal),
      detail: "Customer paid in full and Ni Hao is paid. Send the friend their 10%, then tap Paid.",
      href: "/admin/finance/ledger?view=split",
      rows: table(referrals.map((item) => row([
        `${esc(item.referrerName || item.referralCode || "Friend")}${item.referralCode && item.referrerName ? ` <span class="muted">${esc(item.referralCode)}</span>` : ""}`,
        `${shipmentLink(item.id, item.tracking)} · ${esc(nth(item.number))} of 3`,
        esc(item.referrerPayTo || "—"),
        canWrite && referralCsrf
          ? referralPayForm(item, { path: "/admin/customers", csrf: referralCsrf, back: "dashboard" })
          : `<span class="finance-number">${esc(pesos(item.commission))}</span>`,
      ]))),
    },
    {
      show: followups.length > 0,
      n: followups.length,
      id: "attention-followups",
      label: followups.length === 1 ? "Lead follow-up due" : "Lead follow-ups due",
      detail: "Message ready on the Leads page. Send it from WhatsApp or Messenger, then tap Sent.",
      href: "/admin/leads#followups",
    },
  ].filter((item) => item.show);

  // These stages always show, even at 0. Awaiting Supplier Dispatch and China Customs
  // were taken out because KargoDoor does not use them (Em, 2026-12-22).
  const stages = [
    "China Warehouse", "China Port", "Sea Transit", "Air Transit",
    "Manila Port", "Gatepass", "Malabon Warehouse", "Delivered",
  ];
  // Any other status still on a shipment gets its own box, so no shipment goes missing from the counts.
  const pipeline = [...stages, ...[...statusCounts.keys()].filter((status) => !stages.includes(status))]
    .map((status) => ({ status, n: statusCounts.get(status) ?? 0 }));

  // Card look follows Ni Hao's Shipment Status Breakdown (Em, 2026-12-22): [color key, Lucide icon (ISC)].
  const stageLook: Record<string, [string, string]> = {
    "Awaiting Supplier Dispatch": ["wait", `<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>`],
    "China Warehouse": ["cnwh", `<path d="M18 21V10a1 1 0 0 0-1-1H7a1 1 0 0 0-1 1v11"/><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 1.132-1.803l7.95-3.974a2 2 0 0 1 1.837 0l7.948 3.974A2 2 0 0 1 22 8z"/><path d="M6 13h12"/><path d="M6 17h12"/>`],
    "China Port": ["cnport", `<path d="M12 10.189V14"/><path d="M12 2v3"/><path d="M19 13V7a2 2 0 0 0-2-2H7a2 2 0 0 0-2 2v6"/><path d="M19.38 20A11.6 11.6 0 0 0 21 14l-8.188-3.639a2 2 0 0 0-1.624 0L3 14a11.6 11.6 0 0 0 2.81 7.76"/><path d="M2 21c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1s1.2 1 2.5 1c2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/>`],
    "Sea Transit": ["transit", `<path d="M2 12q2.5 2 5 0t5 0 5 0 5 0"/><path d="M2 19q2.5 2 5 0t5 0 5 0 5 0"/><path d="M2 5q2.5 2 5 0t5 0 5 0 5 0"/>`],
    "Air Transit": ["transit", `<path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z"/>`],
    "Manila Port": ["mnlport", `<path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0"/><circle cx="12" cy="10" r="3"/>`],
    "Gatepass": ["gate", `<path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z"/><path d="M14 2v5a1 1 0 0 0 1 1h5"/><path d="m9 15 2 2 4-4"/>`],
    "Malabon Warehouse": ["malabon", `<path d="M10 12h4"/><path d="M10 8h4"/><path d="M14 21v-3a2 2 0 0 0-4 0v3"/><path d="M6 10H4a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-2"/><path d="M6 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16"/>`],
    "Delivered": ["done", `<path d="M21.801 10A10 10 0 1 1 17 3.335"/><path d="m9 11 3 3L22 4"/>`],
  };

  const resultCard = (label: string, amount: bigint, note: string) => `<div class="money-card ${amount < BigInt(0) ? "money-out money-down" : "money-have"}">
            <span>${label}</span>
            <strong>${esc(financePesos(amount))}</strong>
            <small class="muted">${note}</small>
          </div>`;

  return page(
    "Dashboard",
    `
      <style>
        .dashboard-topbar{display:flex;align-items:center;justify-content:space-between;gap:20px;margin-bottom:16px}
        .dashboard-date{margin:0;color:#3d3d3a}
        .dashboard-actions{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:10px}
        .dashboard-actions .button{white-space:nowrap}
        ${MEETINGS_CSS}
        html body .admin-content>section.dashboard-panel,html body .mt-pair>section.dashboard-panel{--sec-bg:#fff;border:1px solid #dbe5ec;border-radius:14px;padding:18px 20px;min-width:0;margin-bottom:16px}
        html body .mt-pair>section.dashboard-panel{margin-bottom:0}
        .dashboard-panel-header{display:flex;align-items:center;justify-content:space-between;gap:16px;margin-bottom:12px}
        .dashboard-panel-header h2{margin:0}
        .dashboard-panel .panel-link{white-space:nowrap;font-weight:600}
        .dashboard-panel .table{margin-top:14px}
        .dashboard-panel table{margin-bottom:0}
        .dashboard-panel th,.dashboard-panel td{vertical-align:middle}
        .status-pill{display:inline-block;border-radius:999px;padding:3px 8px;background:#eef4f8;font-size:.88rem;white-space:nowrap}
        .attention-list{list-style:none;margin:0;padding:0}
        .attention-list>li{position:relative;border-bottom:1px solid #e6edf4;min-width:0}
        .attention-list>li:last-child{border-bottom:0}
        .attention-head{display:flex;align-items:center;gap:10px;padding:12px 84px 12px 4px;color:#0b1f45;min-width:0;list-style:none}
        summary.attention-head{cursor:pointer}
        .attention-head::-webkit-details-marker{display:none}
        summary.attention-head:hover{background:#f6f9ff}
        .attention-text{display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 10px;min-width:0}
        .attention-text .finance-number{white-space:nowrap}
        .attention-n{flex:0 0 auto;display:inline-flex;align-items:center;justify-content:center;min-width:34px;height:24px;padding:0 7px;border-radius:999px;background:#1356c9;color:#fff;font-size:.9rem;font-weight:800}
        .attention-warn .attention-n{background:#c62828}
        .attention-list details .when-open,.attention-list details[open] .when-closed{display:none}
        .attention-list details[open] .when-open{display:inline}
        .recent-shipments{margin-top:10px}
        .recent-shipments>summary{cursor:pointer;color:#0753ad;font-weight:700;list-style:none;display:inline-block}
        .recent-shipments>summary::-webkit-details-marker{display:none}
        .recent-shipments:not([open]) .when-open,.recent-shipments[open] .when-closed{display:none}
        .attention-list .table{margin:0 0 12px}
        .attention-table td{padding:8px;vertical-align:middle;background:transparent!important}
        .attention-table td:last-child{text-align:right;white-space:nowrap}
        .attention-act{font-weight:700}
        .referral-pay{display:inline-flex;gap:6px;align-items:center;margin:0}
        .referral-pay select{width:auto;margin:0;padding:5px 8px}
        .referral-pay button{padding:6px 14px}
        .attention-list strong{font-size:1.06rem}
        .attention-detail{color:#3d3d3a;font-size:1rem}
        .attention-toggle{color:#1356c9;font-weight:700;font-size:1rem;white-space:nowrap}
        .attention-go{position:absolute;top:6px;right:0;display:inline-flex;align-items:center;min-height:40px;padding:0 6px;font-weight:700;font-size:1.04rem;text-decoration:none;white-space:nowrap}
        .attention-go:hover{text-decoration:underline}
        .money-cards{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px}
        .money-card{border:1px solid #dbe5ec;border-top:4px solid #1356c9;border-radius:10px;padding:14px 16px;min-width:0}
        .money-card.money-have{border-top-color:#2e7d32}
        .money-card.money-out{border-top-color:#c62828}
        html body .money-card.money-down{background:#fff5f4}html body .money-card.money-down strong{color:#b3261e}
        .money-card span{display:block;color:#3d3d3a;font-size:1rem}
        .money-card strong{display:block;color:#154876;font-size:1.5rem;line-height:1.2;margin-top:4px;overflow-wrap:anywhere}
        .dashboard-pipeline{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}
        @media(min-width:1600px){.dashboard-pipeline{grid-template-columns:repeat(8,minmax(0,1fr))}}
        .pipeline-stage{display:flex;flex-direction:column;align-items:center;background:var(--st-bg,#f8fafc);border:1px solid var(--st-line,#cbd5e1);border-radius:10px;padding:14px 8px;min-width:0;text-align:center;text-decoration:none;color:inherit}
        .pipeline-stage:hover,.pipeline-stage:focus-visible{border-color:var(--st-icon,#64748b)}
        .pipeline-stage svg{flex:none;width:28px;height:28px;margin-bottom:8px;color:var(--st-icon,#64748b);fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
        .pipeline-stage span{color:#3d3d3a;font-size:1rem;font-weight:600;line-height:1.25}
        .pipeline-stage strong{margin-top:auto;padding-top:4px;color:#0b1f45;font-size:1.7rem;line-height:1.2}
        html body .pipeline-stage small{color:#3d3d3a;font-size:1rem}
        .stage-wait{--st-bg:#f8fafc;--st-line:#cbd5e1;--st-icon:#64748b}
        .stage-cnwh{--st-bg:#fff7ed;--st-line:#fed7aa;--st-icon:#ea580c}
        .stage-cnport{--st-bg:#faf5ff;--st-line:#e9d5ff;--st-icon:#9333ea}
        .stage-transit{--st-bg:#ecfeff;--st-line:#a5f3fc;--st-icon:#0e7490}
        .stage-mnlport{--st-bg:#eef2ff;--st-line:#c7d2fe;--st-icon:#4f46e5}
        .stage-gate{--st-bg:#eff6ff;--st-line:#bfdbfe;--st-icon:#2563eb}
        .stage-malabon{--st-bg:#fefce8;--st-line:#fde047;--st-icon:#a16207}
        .stage-done{--st-bg:#f0fdf4;--st-line:#bbf7d0;--st-icon:#16a34a}
        .pipeline-hint{margin:10px 0 0;font-size:1rem}
        @media(max-width:760px){
          .dashboard-topbar{flex-direction:column;align-items:stretch}
          .dashboard-actions{justify-content:flex-start}
          .money-cards{grid-template-columns:1fr}
          .dashboard-pipeline{grid-template-columns:1fr 1fr}
          .attention-head{align-items:flex-start}
          .attention-detail{flex-basis:100%}
        }
      </style>

      <div class="dashboard-topbar">
        <p class="dashboard-date">Welcome back, ${esc(user.name)}.</p>
        ${
          canWrite
            ? `<div class="dashboard-actions">
                <a class="button" href="/admin/quotations?new=1">+ New Quotation</a>
                <a class="button" href="/admin/shipments?new=1">+ Add Shipment</a>
              </div>`
            : ""
        }
      </div>


      <section class="dashboard-panel" id="attention">
        <div class="dashboard-panel-header">
          <h2>${attention.length ? `Today: ${plural(attention.length, "thing", "things")} to do` : "Today"}</h2>
        </div>
        ${referralPaid ? '<p class="notice" role="status">Referral paid and saved to Expenses.</p>' : ""}
        ${
          attention.length
            ? `<ul class="attention-list">${attention
                .map((item) => {
                  const head = `<span class="attention-n">${item.n}</span><span class="attention-text"><strong>${esc(item.label)}</strong>${item.amount ? `<span class="finance-number">${esc(item.amount)}</span>` : ""}<span class="attention-detail">${esc(item.detail)}</span>`;
                  return `<li class="${item.warn ? "attention-warn" : ""}" id="${item.id}">${
                    item.rows
                      ? `<details${item.id === "attention-referrals" && referralPaid ? " open" : ""}><summary class="attention-head">${head}<span class="attention-toggle"><span class="when-closed">Show list ▾</span><span class="when-open">Hide list ▴</span></span></span></summary>${item.rows}</details>`
                      : `<div class="attention-head">${head}</span></div>`
                  }<a class="attention-go" href="${esc(item.href)}" aria-label="Open: ${esc(item.label)}">Open ›</a></li>`;
                })
                .join("")}</ul>`
            : `<p class="muted">All caught up. Nothing needs action right now.</p>`
        }
      </section>

      <section class="dashboard-panel dashboard-money">
        <div class="dashboard-panel-header">
          <h2>Money</h2>
          <a class="panel-link" href="/admin/finance/ledger">Open Money →</a>
        </div>
        <div class="money-cards">
          ${resultCard("Result so far", simple.allTimeProfit, simple.allTimeProfit < BigInt(0) ? "We are still negative, after all expenses" : "Profit after all expenses")}
          ${resultCard("After current shipments", simple.overallProfit, "Once they are billed and paid")}
          <div class="money-card">
            <span>Money in the bank</span>
            <strong>${esc(financePesos(simple.cash))}</strong>
            <small class="muted">UnionBank + GCash</small>
          </div>
          <div class="money-card${simple.ownersBalance < BigInt(0) ? " money-out" : ""}">
            <span>${simple.ownersBalance > BigInt(0) ? "Owners' cash" : "Owed to owners"}</span>
            <strong>${esc(financePesos(simple.ownersBalance < BigInt(0) ? -simple.ownersBalance : simple.ownersBalance))}</strong>
            <small class="muted">${simple.ownersBalance > BigInt(0) ? "Owner money not spent yet" : "Costs Em &amp; Archie paid themselves"}</small>
          </div>
          <div class="money-card">
            <span>Coming in from customers</span>
            <strong>${esc(financePesos(simple.comingIn))}</strong>
          </div>
          <div class="money-card money-out">
            <span>Going out to Ni Hao</span>
            <strong>${esc(financePesos(simple.goingOut))}</strong>
          </div>
        </div>
      </section>

      <section class="dashboard-panel dashboard-shipments">
        <div class="dashboard-panel-header">
          <h2>Shipments · ${esc(count(summary?.active))} active</h2>
          <a class="panel-link" href="/admin/shipments">All shipments →</a>
        </div>

        <div class="dashboard-pipeline">
          ${pipeline
            .map(
              (stage) => `
                <a class="pipeline-stage stage-${(stageLook[stage.status] ?? stageLook["Awaiting Supplier Dispatch"])[0]}" href="${esc(statusLink(stage.status))}">
                  <svg viewBox="0 0 24 24" aria-hidden="true">${(stageLook[stage.status] ?? stageLook["Awaiting Supplier Dispatch"])[1]}</svg>
                  <span>${esc(stage.status)}</span>
                  <strong>${stage.n}</strong>
                  <small>${stage.n === 1 ? "shipment" : "shipments"}</small>
                </a>`,
            )
            .join("")}
        </div>
        <p class="muted pipeline-hint">Click a stage to see its shipments.</p>

        ${
          recent.length
            ? `<details class="recent-shipments"><summary><span class="when-closed">Show recently updated shipments ▾</span><span class="when-open">Hide recently updated shipments ▴</span></summary><div class="table">
                <table>
                  <thead>
                    <tr>
                      <th>Recently updated</th>
                      <th>Customer</th>
                      <th>Status</th>
                      <th>Customer paid</th>
                      <th>Ni Hao paid</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${recent
                      .map(
                        (r) => `
                          <tr>
                            <td>${recordLink("shipments", r.id, r.tracking_number)}</td>
                            <td>${esc(r.full_name)}</td>
                            <td><span class="status-pill">${esc(r.status)}</span></td>
                            <td>${customerPaidPill(r)}</td>
                            <td>${Number(r.nihao_paid) ? pill("green", "Paid") : pill("amber", "Not paid")}</td>
                          </tr>`,
                      )
                      .join("")}
                  </tbody>
                </table>
              </div></details>`
            : `<p class="muted">No shipments yet.</p>`
        }
      </section>

      ${meetings ? meetingsPanel(meetings, csrf, canWrite, meetingSaved) : '<section class="dashboard-panel" id="meetings"><h2>Meetings</h2><p class="muted">Meetings is almost ready: the database update (migration 0051) still needs to be applied.</p></section>'}
    `,
    user.name,
    200,
    {},
    canWrite,
  );
}

export async function finance(
  db: D1Database,
  url: URL,
  user: string,
  canWrite = true,
) {
  const { q, number, offset } = filters(url);
  const missing = url.searchParams.get("missing") === "1";
  const range = financeRange(url);

  const total = await freightSummary(db, range);

  const rows = (
    await db
      .prepare(
        `SELECT s.id,s.tracking_number,c.full_name,s.status,s.shipping_charge+s.additional_fee AS shipping_charge,s.nihao_cost
        FROM shipments s
        JOIN customers c ON c.id=s.customer_id
        WHERE s.status != 'Cancelled'
          AND s.archived_at IS NULL
        AND (
          instr(lower(s.tracking_number),lower(?))>0
          OR instr(lower(c.full_name),lower(?))>0
        )
        AND (?=0 OR s.nihao_cost IS NULL)
        AND (
          ? = ''
          OR COALESCE(
            NULLIF(s.warehouse_received_date, ''),
            date(s.created_at, '+8 hours')
          ) >= ?
        )
        AND (
          ? = ''
          OR COALESCE(
            NULLIF(s.warehouse_received_date, ''),
            date(s.created_at, '+8 hours')
          ) <= ?
        )
        ORDER BY s.updated_at DESC,s.id
        LIMIT 26 OFFSET ?`,
      )
      .bind(
        q,
        q,
        missing ? 1 : 0,
        range.from,
        range.from,
        range.to,
        range.to,
        offset,
      )
      .all<RecordData>()
  ).results;

  return page(
    "Freight margin",
    `
      <p>
        <a href="/admin/finance/ledger">
          Money
        </a>
        ·
        <a href="/admin/finance/expenses">
          Expenses
        </a>
      </p>

      <p class="muted">
        ${esc(range.from || "All dates")}
        through
        ${esc(range.to || "all dates")}.
        Shipment date: warehouse receipt,
        otherwise Philippine creation date.
      </p>

      ${cards([
        [
          "Costed freight charges",
          pesos(total?.charges),
        ],
        [
          "Ni Hao freight costs",
          pesos(total?.costs),
        ],
        [
          "Freight margin",
          pesos(total?.margin),
        ],
        [
          "Costs still needed",
          Number(total?.shipments ?? 0) -
            Number(total?.costed ?? 0),
        ],
      ])}

      <p class="muted">
        Totals cover non-cancelled shipments in the
        selected date range with a recorded Ni Hao cost,
        regardless of the search below.
        Freight margin = KargoDoor freight charge − Ni Hao freight cost.
        Delivery charges and other expenses are excluded;
        this is not net income or cash received.
      </p>

      <section>
        <form
          action="/admin/finance"
          method="get"
          class="search"
        >
          ${hidden("report", "freight")}
          ${hidden("from", range.from)}
          ${hidden("to", range.to)}

          <label>
            Search shipment or customer
            <input
              name="q"
              maxlength="160"
              value="${esc(q)}"
            >
          </label>

          <label>
            Cost status
            <select name="missing">
              <option value="0">
                All costs
              </option>

              <option
                value="1"${
                  missing ? " selected" : ""
                }
              >
                Cost not entered
              </option>
            </select>
          </label>

          <button>
            Search
          </button>

          <a href="/admin/finance?report=freight&amp;from=${esc(
            range.from,
          )}&amp;to=${esc(range.to)}">
            Clear
          </a>
        </form>
      </section>

      <section>
        ${
          rows.length
            ? `<div class="table">
                 <table>
                   <thead>
                     <tr>
                       <th>
                         Shipment / customer
                       </th>
                       <th>Status</th>
                       <th>Freight charge</th>
                       <th>Ni Hao cost</th>
                       <th>Freight margin</th>
                     </tr>
                   </thead>

                   <tbody>
                     ${rows
                       .slice(0, 25)
                       .map(
                         (r) => `
                           <tr>
                             <td>
                               ${recordLink(
                                 "shipments",
                                 r.id,
                                 r.tracking_number,
                               )}
                               <br>
                               <span class="muted">
                                 ${esc(r.full_name)}
                               </span>
                             </td>

                             <td>
                               ${esc(r.status)}
                             </td>

                             <td>
                               ${esc(
                                 pesos(
                                   r.shipping_charge,
                                 ),
                               )}
                             </td>

                             <td>
                               ${
                                 r.nihao_cost === null
                                   ? "Not entered"
                                   : esc(
                                       pesos(
                                         r.nihao_cost,
                                       ),
                                     )
                               }
                             </td>

                             <td>
                               ${
                                 r.nihao_cost === null
                                   ? "—"
                                   : esc(
                                       pesos(
                                         Number(
                                           r.shipping_charge,
                                         ) -
                                           Number(
                                             r.nihao_cost,
                                           ),
                                       ),
                                     )
                               }
                             </td>
                           </tr>
                         `,
                       )
                       .join("")}
                   </tbody>
                 </table>
               </div>`
            : `<p>No matching shipments.</p>`
        }

        ${pager(
          url,
          number,
          rows.length > 25,
        )}
      </section>
    `,
    user,
    200,
    {},
    canWrite,
  );
}

const fieldLabels: Record<string, string> = {
  nihao_cost: "Ni Hao freight cost",
  shipping_charge: "KargoDoor freight charge",
  delivery_charge: "Delivery charge",
  cbm: "CBM",
  weight_kg: "Weight (kg)",
};

function changes(row: RecordData) {
  const before =
    JSON.parse(
      String(row.old_value ?? "{}"),
    ) ?? {};

  const after =
    JSON.parse(
      String(row.new_value ?? "{}"),
    ) ?? {};

  const keys = [
    ...new Set([
      ...Object.keys(before),
      ...Object.keys(after),
    ]),
  ].filter(
    (k) =>
      ![
        "id",
        "created_at",
        "updated_at",
      ].includes(k) &&
      before[k] !== after[k],
  );

  const value = (
    key: string,
    v: unknown,
  ) =>
    v === null ||
    v === undefined ||
    v === ""
      ? "—"
      : [
            "nihao_cost",
            "shipping_charge",
            "delivery_charge",
          ].includes(key)
        ? esc(pesos(v))
        : esc(v);

  return `<details>
    <summary>
      View ${keys.length} changed fields
    </summary>

    <dl>
      ${keys
        .map(
          (k) =>
            `<dt>
               ${esc(
                 fieldLabels[k] ??
                   k.replaceAll(
                     "_",
                     " ",
                   ),
               )}
             </dt>
             <dd>
               ${value(
                 k,
                 before[k],
               )}
               →
               ${value(
                 k,
                 after[k],
               )}
             </dd>`,
        )
        .join("")}
    </dl>
  </details>`;
}

/** The latest changes to one shipment, for the Activity tab on its page. */
export async function recordActivity(db: D1Database, shipmentId: string) {
  const { results } = await db.prepare(`SELECT a.*, u.name AS admin_name FROM activity_log a
    JOIN admin_users u ON u.id = a.admin_user_id
    WHERE a.entity_type = 'shipments' AND a.entity_id = ?
    ORDER BY a.created_at DESC, a.id LIMIT 10`).bind(shipmentId).all<RecordData>();
  if (!results.length) return '<p class="muted">No activity yet.</p>';
  return results.map((row) => `<div class="sv-activity">
      <p><strong>${esc(String(row.action).replaceAll("_", " "))}</strong> <small class="muted">${esc(row.admin_name)} · ${esc(manilaDateTime(row.created_at))}</small></p>
      ${changes(row)}
    </div>`).join("");
}

export async function activity(
  db: D1Database,
  url: URL,
  user: string,
) {
  const {
    q,
    number,
    offset,
  } = filters(url);

  const type =
    url.searchParams.get(
      "entity_type",
    ) ?? "";

  const id =
    url.searchParams.get(
      "entity_id",
    ) ?? "";

  if (
    (type &&
      ![
        "customers",
        "shipments",
        "invoices",
        "payments",
      ].includes(type)) ||
    (id &&
      !/^[\da-f-]{36}$/i.test(id))
  ) {
    throw new AdminError(
      "Invalid activity filter.",
    );
  }

  const rows = (
    await db
      .prepare(
        `SELECT a.*,u.name AS admin_name,
        COALESCE(c.customer_code,s.tracking_number,i.invoice_number,pi.invoice_number,l.lead_code,q.quotation_number,b.booking_ref,su.full_name,e.description,a.entity_id) AS record_label,
        COALESCE(c.full_name,sc.full_name,ic.full_name,pc.full_name,l.full_name,b.full_name) AS record_person
        FROM activity_log a
        JOIN admin_users u
          ON u.id=a.admin_user_id
        LEFT JOIN customers c
          ON a.entity_type='customers'
          AND c.id=a.entity_id
        LEFT JOIN shipments s
          ON a.entity_type='shipments'
          AND s.id=a.entity_id
        LEFT JOIN invoices i
          ON a.entity_type='invoices'
          AND i.id=a.entity_id
        LEFT JOIN payments p
          ON a.entity_type='payments'
          AND p.id=a.entity_id
        LEFT JOIN invoices pi
          ON p.invoice_id=pi.id
        LEFT JOIN customers sc
          ON sc.id=s.customer_id
        LEFT JOIN customers ic
          ON ic.id=i.customer_id
        LEFT JOIN customers pc
          ON pc.id=p.customer_id
        LEFT JOIN leads l
          ON a.entity_type='leads'
          AND l.id=a.entity_id
        LEFT JOIN quotations q
          ON a.entity_type='quotations'
          AND q.id=a.entity_id
        LEFT JOIN bookings b
          ON a.entity_type='bookings'
          AND b.id=a.entity_id
        LEFT JOIN customer_signups su
          ON a.entity_type='customer_signups'
          AND su.id=a.entity_id
        LEFT JOIN expenses e
          ON a.entity_type='expenses'
          AND e.id=a.entity_id
        WHERE
          (?='' OR a.entity_type=?)
          AND (?='' OR a.entity_id=?)
          AND (
            instr(lower(u.name),lower(?))>0
            OR instr(lower(a.action),lower(?))>0
            OR instr(
              lower(
                COALESCE(
                  c.customer_code,
                  s.tracking_number,
                  i.invoice_number,
                  pi.invoice_number,
                  l.lead_code,
                  q.quotation_number,
                  b.booking_ref,
                  e.description,
                  a.entity_id
                )
              ),
              lower(?)
            )>0
            OR instr(lower(COALESCE(c.full_name,sc.full_name,ic.full_name,pc.full_name,l.full_name,b.full_name,su.full_name,'')),lower(?))>0
          )
        ORDER BY a.created_at DESC,a.id
        LIMIT 26 OFFSET ?`,
      )
      .bind(
        type,
        type,
        id,
        id,
        q,
        q,
        q,
        q,
        offset,
      )
      .all<RecordData>()
  ).results;

  return page(
    "Activity log",
    `${compactListCss}<div class="compact-list">
      <p class="muted">
        Changes are recorded automatically.
        Activity records cannot be edited or deleted.
        Times are Philippine time.
      </p>

      <section>
        <form
          action="/admin/activity"
          method="get"
          class="search"
        >
          ${
            id
              ? hidden(
                  "entity_id",
                  id,
                )
              : ""
          }

          <label>
            Search code, name, admin or action
            <input
              name="q"
              maxlength="160"
              value="${esc(q)}"
            >
          </label>

          <label>
            Record type
            <select name="entity_type">
              <option value="">
                All records
              </option>

              ${[
                "customers",
                "shipments",
                "invoices",
                "payments",
              ]
                .map(
                  (t) =>
                    `<option
                       value="${t}"${
                         type === t
                           ? " selected"
                           : ""
                       }
                     >
                       ${esc(
                         t[0].toUpperCase() +
                           t.slice(1),
                       )}
                     </option>`,
                )
                .join("")}
            </select>
          </label>

          <button>
            Search
          </button>

          <a href="/admin/activity">
            Clear
          </a>
        </form>
      </section>

      <section>
        ${
          rows.length
            ? `<div class="table">
                 <table>
                   <thead>
                     <tr>
                       <th>Date / admin</th>
                       <th>Record</th>
                       <th>Action / changes</th>
                     </tr>
                   </thead>

                   <tbody>
                     ${rows
                       .slice(0, 25)
                       .map(
                         (r) => `
                           <tr>
                             <td>
                               <time>
                                 ${esc(
                                   manilaDateTime(r.created_at),
                                 )}
                               </time>
                               <br>
                               ${esc(
                                 r.admin_name,
                               )}
                             </td>

                             <td>
                               ${recordLink(
                                 r.entity_type,
                                 r.entity_id,
                                 r.record_label,
                               )}
                               ${recordTypeName(r.entity_type) && !longId.test(String(r.record_label)) ? `<br><small class="muted">${esc([recordTypeName(r.entity_type), r.record_person].filter(Boolean).join(" · "))}</small>` : ""}
                             </td>

                             <td>
                               ${esc(
                                 String(
                                   r.action,
                                 ).replaceAll(
                                   "_",
                                   " ",
                                 ),
                               )}
                               ${changes(r)}
                             </td>
                           </tr>
                         `,
                       )
                       .join("")}
                   </tbody>
                 </table>
               </div>`
            : `<p>
                 No matching activity.
               </p>`
        }

        ${pager(
          url,
          number,
          rows.length > 25,
        )}
      </section></div>
    `,
    user,
  );
}
