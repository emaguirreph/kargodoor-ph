// Inquiries by source, followed through to quotations, bookings and paid shipments (Em, 2026-12-23).
// Every count comes from a saved link between records. Nothing is matched by name or guessed.
// No Next.js imports, so the cron (custom-worker.ts) and node:sqlite tests can use it.
import type { D1Database } from "@cloudflare/workers-types";
import { NOT_RECORDED } from "@/lib/inquiry-source";
import { missingSourceTable } from "./inquiry-source";

export const PORTAL_CHANNEL = "Customer portal (existing customer)";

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
