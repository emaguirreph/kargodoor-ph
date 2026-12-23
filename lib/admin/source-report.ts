// Inquiries by source, followed through to quotations, bookings and paid shipments (Em, 2026-12-23).
// Every count comes from a saved link between records. Nothing is matched by name or guessed.
import type { D1Database } from "@cloudflare/workers-types";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { NOT_RECORDED } from "@/lib/inquiry-source";
import { compactListCss } from "./compact-list";
import { missingSourceTable } from "./inquiry-source";
import { AdminError, authenticate, canMutateAdmin, isRestrictedStaff, type AdminEnv } from "./security";
import { esc, page, pesos } from "./ui";

export const PORTAL_CHANNEL = "Customer portal (existing customer)";
export const sourceReportPath = "/admin/inquiry-sources";
const DAY = 24 * 3600_000;

export type SourceRow = {
  channel: string; leads: number; bookings: number; signups: number; inquiries: number;
  quotations: number; shipments: number; paidShipments: number; /** Centavos customers have paid. */ paid: number;
};
type Inquiry = { type: "lead" | "booking" | "signup"; id: string; channel: string };

/** Inquiries received in [from, to), and what they have turned into up to now. */
export async function readSourceReport(db: D1Database, from: string, to: string): Promise<{ rows: SourceRow[]; total: SourceRow; ready: boolean }> {
  let ready = true;
  const load = async (kind: Inquiry["type"], table: string, extra = "") => {
    const channel = (joined: boolean) => {
      const base = joined ? "s.channel" : "NULL";
      return kind === "booking" ? `COALESCE(${base}, CASE WHEN t.source='portal' THEN '${PORTAL_CHANNEL}' END)` : base;
    };
    const sql = (joined: boolean) => `SELECT t.id, ${channel(joined)} AS channel FROM ${table} t ${joined ? `LEFT JOIN inquiry_sources s ON s.record_type='${kind}' AND s.record_id=t.id` : ""}
      WHERE t.created_at>=? AND t.created_at<? AND upper(t.full_name) NOT LIKE 'TEST%' ${extra}`;
    const run = (joined: boolean) => db.prepare(sql(joined)).bind(from, to).all<{ id: string; channel: string | null }>();
    const rows = await run(true).catch((error) => { if (!missingSourceTable(error)) throw error; ready = false; return run(false); });
    return rows.results.map((row): Inquiry => ({ type: kind, id: row.id, channel: row.channel ?? NOT_RECORDED }));
  };
  const inquiries = [...await load("booking", "bookings"), ...await load("lead", "leads"), ...await load("signup", "customer_signups")];

  // Links from each inquiry to its shipments. A shipment is credited once: its own booking first,
  // then the lead its quotation was made from, then the sign-up of the customer who owns it.
  const links = async (sql: string) => (await db.prepare(sql).bind(from, to).all<{ inquiry: string; quotation: string | null; shipment: string | null }>()
    .catch((error) => { if (!missingSourceTable(error)) throw error; ready = false; return { results: [] }; })).results;
  const live = "s.archived_at IS NULL AND s.status!='Cancelled'";
  const [viaBooking, viaLead, viaSignup] = await Promise.all([
    links(`SELECT b.id AS inquiry, NULL AS quotation, s.id AS shipment FROM bookings b JOIN shipments s ON s.id=b.shipment_id AND ${live} WHERE b.created_at>=? AND b.created_at<?`),
    links(`SELECT l.id AS inquiry, q.id AS quotation, s.id AS shipment FROM leads l JOIN quotations q ON q.lead_id=l.id AND q.archived_at IS NULL AND q.status!='Cancelled'
      LEFT JOIN shipments s ON s.source_quotation_id=q.id AND ${live} WHERE l.created_at>=? AND l.created_at<?`),
    links(`SELECT u.id AS inquiry, NULL AS quotation, s.id AS shipment FROM customer_signups u JOIN shipments s ON s.customer_id=u.customer_id AND s.created_at>=u.created_at AND ${live} WHERE u.created_at>=? AND u.created_at<?`),
  ]);
  const money = new Map((await db.prepare(`SELECT i.shipment_id AS id, i.total+i.other_charge AS total, i.status, COALESCE((SELECT SUM(amount) FROM payments WHERE invoice_id=i.id),0) AS paid
    FROM invoices i WHERE i.status!='Void' AND i.archived_at IS NULL AND i.shipment_id IS NOT NULL`).all<{ id: string; total: number; status: string; paid: number }>()).results.map((row) => [row.id, row]));

  const blank = (channel: string): SourceRow => ({ channel, leads: 0, bookings: 0, signups: 0, inquiries: 0, quotations: 0, shipments: 0, paidShipments: 0, paid: 0 });
  const byChannel = new Map<string, SourceRow>(), channelOf = new Map<string, SourceRow>();
  for (const inquiry of inquiries) {
    const row = byChannel.get(inquiry.channel) ?? blank(inquiry.channel);
    byChannel.set(inquiry.channel, row);
    channelOf.set(inquiry.id, row);
    row.inquiries++;
    row[inquiry.type === "lead" ? "leads" : inquiry.type === "booking" ? "bookings" : "signups"]++;
  }
  const quoted = new Set<string>(), credited = new Set<string>();
  for (const link of [...viaBooking, ...viaLead, ...viaSignup]) {
    const row = channelOf.get(link.inquiry);
    if (!row) continue;
    if (link.quotation && !quoted.has(link.quotation)) { quoted.add(link.quotation); row.quotations++; }
    if (!link.shipment || credited.has(link.shipment)) continue;
    credited.add(link.shipment);
    row.shipments++;
    const bill = money.get(link.shipment);
    if (!bill) continue;
    row.paid += Number(bill.paid);
    if (bill.status === "Paid" || (Number(bill.total) > 0 && Number(bill.paid) >= Number(bill.total))) row.paidShipments++;
  }
  const rows = [...byChannel.values()].sort((a, b) => b.paid - a.paid || b.inquiries - a.inquiries || a.channel.localeCompare(b.channel));
  const total = rows.reduce((sum, row) => {
    for (const key of ["leads", "bookings", "signups", "inquiries", "quotations", "shipments", "paidShipments", "paid"] as const) sum[key] += row[key];
    return sum;
  }, blank("Total"));
  return { rows, total, ready };
}

const periods = [7, 30, 90] as const;

export async function sourceReportPage(request: Request, envOverride?: AdminEnv): Promise<Response> {
  try {
    const env = envOverride ?? ((await getCloudflareContext()).env as unknown as AdminEnv);
    const user = await authenticate(request, env);
    if (isRestrictedStaff(user)) throw new AdminError("This account can access only Quotations and Expenses.", 403);
    const asked = Number(new URL(request.url).searchParams.get("days") ?? 30);
    const days = periods.find((n) => n === asked) ?? 30, now = Date.now();
    const { rows, total, ready } = await readSourceReport(env.ADMIN_DB, new Date(now - days * DAY).toISOString(), new Date(now + 60_000).toISOString());
    const cells = (row: SourceRow) => [row.inquiries, row.leads, row.bookings, row.signups, row.quotations, row.shipments, row.paidShipments].map((n) => `<td>${n}</td>`).join("") + `<td>${pesos(row.paid)}</td>`;
    const link = (row: SourceRow) => row.leads ? `<a href="/admin/leads?from=${encodeURIComponent(row.channel)}">${esc(row.channel)}</a>` : esc(row.channel);
    return page("Inquiry Sources", `${compactListCss}<div class="compact-list">
      ${ready ? "" : '<section><p class="notice">Sources start saving after database update 0059 is applied. Until then everything shows as Not recorded.</p></section>'}
      <section><h2>Where inquiries came from, last ${days} days</h2>
      <p class="actions">${periods.map((n) => `<a${n === days ? ' class="button" aria-current="true"' : ""} href="${sourceReportPath}?days=${n}">${n} days</a>`).join("")}</p>
      ${rows.length ? `<div class="table"><table><thead><tr><th>Source</th><th>Inquiries</th><th>Leads</th><th>Bookings</th><th>Sign-ups</th><th>Quotations</th><th>Shipments</th><th>Fully paid</th><th>Paid so far</th></tr></thead>
        <tbody>${rows.map((row) => `<tr><td>${link(row)}</td>${cells(row)}</tr>`).join("")}<tr style="font-weight:700"><td>Total</td>${cells(total)}</tr></tbody></table></div>` : '<p class="muted">No inquiries in this period.</p>'}</section>
      <section><h2>How to read this</h2><ul>
        <li>Inquiries are leads, bookings and sign-ups added together. One person who does two of these counts twice.</li>
        <li>Shipments and payments are counted only when the records are linked: a booking you approved, a quotation made with the lead's Create Quotation button, or a customer who signed up online.</li>
        <li><b>Direct or unknown</b> means the visitor gave no clue, for example they typed the address. <b>Not recorded</b> means it was before tracking started, or cookies were blocked.</li>
        <li>Messenger, WhatsApp and Viber chats are counted only when someone taps Add inquiry on the Leads page.</li>
        <li>Records named TEST are left out.</li>
      </ul></section></div>`, user.name, 200, {}, canMutateAdmin(user));
  } catch (error) {
    if (!(error instanceof AdminError)) console.error("Inquiry sources", error);
    const err = error instanceof AdminError ? error : new AdminError("Inquiry sources are unavailable.", 500);
    return page("Inquiry Sources", `<p class="notice">${esc(err.message)}</p>`, "", err.status);
  }
}
