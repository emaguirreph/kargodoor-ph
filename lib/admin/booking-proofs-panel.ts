import type { D1Database } from "@cloudflare/workers-types";
import { esc } from "./ui";
import { manilaDateTime } from "./finance-dates";

type Row = Record<string, unknown>;

/** Pending customer proofs, shown at the top of Invoices & Payments. */
export async function pendingProofsPanel(db: D1Database) {
  // Never break Invoices & Payments if the bookings tables are not there yet.
  const rows = await db.prepare(`SELECT p.id, p.source, p.uploaded_at, b.id AS booking_id, b.booking_ref, COALESCE(c.full_name, b.full_name) AS full_name, c.customer_code, s.tracking_number
      FROM customer_payment_proofs p LEFT JOIN bookings b ON b.id = p.booking_id LEFT JOIN customers c ON c.id = p.customer_id LEFT JOIN shipments s ON s.id = p.shipment_id
      WHERE p.status = 'Pending' ORDER BY p.uploaded_at`).all<Row>().then((r) => r.results, () => [] as Row[]);
  if (!rows.length) return "";
  // Every proof opens its own review page here, whether it came from the chat or the portal.
  const link = (row: Row) => `<a href="/admin/invoices?review_proof=${esc(row.id)}">${row.source === "portal" ? "🔐 " : ""}${esc(row.customer_code ?? row.booking_ref ?? "")} · ${esc(row.full_name)}</a>`;
  return `<section class="proofs-waiting"><h2>Proof of payment to check <span class="nav-count">${rows.length}</span></h2>
    <p class="muted">Sent by customers in the website chat or their portal (🔐). Check UnionBank or GCash, then open it to record the payment.</p>
    <ul>${rows.map((row) => `<li>${link(row)}${row.tracking_number ? ` · ${esc(row.tracking_number)}` : ""} <span class="muted">(${esc(manilaDateTime(row.uploaded_at))})</span></li>`).join("")}</ul></section>`;
}

