// Automatic customer updates (Em, 2026-12-04), run by the Cloudflare cron every 15 minutes:
// booking emails (received / approved / declined), shipment status emails (China warehouse,
// departed, Malabon, delivered), the Day 3 courier reminder, Day 30 booking expiry and the
// 12-month inactive mark. Every email is logged once in customer_emails, so nothing goes twice,
// and only recent events are emailed, so nothing old goes out when the key is first added.
import type { D1Database } from "@cloudflare/workers-types";
import { randomUUID } from "node:crypto";
import { type SendEmail } from "@/lib/admin/email-verification";
import { supplierShipmentMessage, supplierShippingMark, warehouseAddress } from "@/lib/admin/shipping-instructions";
import { malabonWarehouseAddress } from "@/lib/warehouse-addresses";

type Row = Record<string, unknown>;
const day = 24 * 3600 * 1000;
const portal = "https://kargodoorph.com/customer";
const peso = (centavos: unknown) => `₱${(Number(centavos ?? 0) / 100).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const first = (name: unknown) => String(name ?? "").trim().split(/\s+/)[0] || "there";
const str = (v: unknown) => String(v ?? "").trim();
/** Shipment stages that wait for the supplier to send the cargo. */
export const waitingStatuses = ["Awaiting Supplier Dispatch", "Pending Warehouse Receipt"] as const;
const waitingSql = `('${waitingStatuses.join("','")}')`;
/** Most emails one run sends (Resend allows about 2 per second and 100 a day on the free plan). */
const perRun = 30;

/** Short supplier message in Chinese for WeChat. */
export function supplierMessageChinese(b: { mark: string; item: string; address: string; phone: string }) {
  return [
    "您好！请把货物寄到以下仓库：", "", b.address, "",
    `唛头（每一箱都要写）：${b.mark}`, `品名：${b.item}`, `客户电话：${b.phone}`, "",
    "请在箱内附上装箱单（中文品名、材质、数量、重量、供应商电话）。",
    "发货后请把快递公司和快递单号发给我。谢谢！",
  ].join("\n");
}

export type Email = { subject: string; text: string };
const footer = ["", "Questions? Reply to this email, message us on Messenger, or WhatsApp / text 0919 932 3077.", "", "KargoDoor PH · China to PH, made simple", "kargodoorph.com"];
const mail = (subject: string, lines: string[]): Email => ({ subject, text: [...lines, ...footer].join("\n") });
export const emailHtml = (text: string) =>
  `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.55;color:#10243a;white-space:pre-wrap">${text
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</div>`;

export function bookingReceivedEmail(b: Row): Email {
  return mail(`We received your booking ${str(b.booking_ref)}: please don't ship yet`, [
    `Hi ${first(b.full_name)}!`, "",
    `We received your booking ${str(b.booking_ref)} for ${str(b.item_type) || str(b.item_description)}.`,
    "Please DON'T ship yet. Our team will check your item with our China warehouse first.",
    "We'll email you as soon as it is approved, usually within the day.",
  ]);
}

export function bookingApprovedEmail(b: Row, code: string, mobile: string): Email {
  const service = str(b.service_type), warehouse = str(b.china_warehouse), item = str(b.item_description);
  const mark = supplierShippingMark(code, service, warehouse);
  const address = warehouseAddress(warehouse);
  return mail(`Booking approved: ${str(b.tracking_number) || str(b.booking_ref)} · ship to our ${warehouse} warehouse`, [
    `Hi ${first(b.full_name)}! 😊`, "",
    `Your booking ${str(b.booking_ref)} is approved ✅ You can tell your supplier to ship now.`, "",
    `Tracking number: ${str(b.tracking_number) || str(b.booking_ref)}`,
    `Service: ${service}`, `Item: ${item}`, `Quantity: ${str(b.quantity_text)}`,
    `Declared size: ${Number(b.est_cbm)} CBM · ${Number(b.est_weight_kg)} kg`,
    `Estimated shipping fee: ${peso(b.approved_amount ?? b.estimate_amount)} (final bill is based on the size our China warehouse measures)`, "",
    "SHIPPING MARK: write this on EVERY box",
    mark, `Item: ${item}`, `Supplier: ${str(b.supplier_contact)}`, `PH phone: ${mobile}`, "",
    `CHINA WAREHOUSE ADDRESS (${warehouse})`, address, "",
    "NEXT STEPS",
    "1. Send the message below to your supplier.",
    "2. Once your supplier ships, send us the courier name and tracking number.",
    "3. We measure your cargo in China and email you the final cost. You pay when it arrives in Malabon.", "",
    "━━━━ MESSAGE FOR YOUR SUPPLIER (English) ━━━━",
    supplierShipmentMessage({ customerName: first(b.full_name), customerCode: code, service, warehouse, item, clientPhone: mobile }), "",
    "━━━━ 给供应商的信息 (Chinese, for WeChat) ━━━━",
    supplierMessageChinese({ mark, item, address, phone: mobile }), "",
    `See it anytime in your portal: ${portal}/shipments`,
  ]);
}

export function bookingDeclinedEmail(b: Row): Email {
  return mail(`About your booking ${str(b.booking_ref)}`, [
    `Hi ${first(b.full_name)},`, "",
    `We're sorry, we can't take booking ${str(b.booking_ref)} (${str(b.item_type) || str(b.item_description)}) right now.`,
    ...(str(b.decline_reason) ? [`Reason: ${str(b.decline_reason)}`] : []),
    "Please DON'T ship this to our warehouse. Message us and we'll help you find another way.",
  ]);
}

export function courierReminderEmail(s: Row): Email {
  return mail(`Reminder: has your supplier shipped ${str(s.tracking_number)}?`, [
    `Hi ${first(s.full_name)}!`, "",
    `It's been a few days since your booking ${str(s.tracking_number)} was approved (${str(s.cargo_item) || str(s.cargo_description)}).`,
    "Once your supplier ships, please send us:",
    "• Courier (e.g. SF Express, ZTO)", "• Tracking / waybill number", "• Number of boxes", "",
    "This lets our China warehouse watch for your cargo.",
    "If your supplier hasn't shipped yet, no problem. Bookings with no courier after 30 days are closed, and you can reopen them in one click.",
  ]);
}

export function expiredEmail(s: Row): Email {
  return mail(`Booking ${str(s.tracking_number)} closed: no courier after 30 days`, [
    `Hi ${first(s.full_name)},`, "",
    `We closed booking ${str(s.tracking_number)} (${str(s.cargo_item) || str(s.cargo_description)}) because we didn't get a courier tracking number in 30 days.`,
    `Still shipping it? Reopen it in one click in your portal: ${portal}/shipments`,
  ]);
}

/** Email for a shipment that just reached a stage, or null for stages we don't email. */
export function statusEmail(s: Row, bill: number | null): Email | null {
  const tn = str(s.tracking_number), status = str(s.status), name = first(s.full_name);
  const cbm = s.verified_cbm ?? s.cbm, kg = s.verified_weight_kg ?? s.weight_kg;
  if (status === "China Warehouse" || status === "Received at Warehouse") return mail(`${tn} arrived at our China warehouse 📦`, [
    `Hi ${name}!`, "", `Your cargo ${tn} arrived at our ${str(s.china_warehouse)} warehouse in China.`, "",
    `Verified size: ${Number(cbm ?? 0)} CBM · ${Number(kg ?? 0)} kg`,
    `Shipping fee: ${peso(s.shipping_charge)}`, "",
    "We'll email you again when it leaves China. You pay when it arrives in Malabon.",
    `Track it anytime: ${portal}/track?q=${encodeURIComponent(tn)}`,
  ]);
  if (status === "Sea Transit" || status === "Air Transit" || status === "In Transit") return mail(`${tn} has left China 🚢`, [
    `Hi ${name}!`, "", `Your cargo ${tn} has left China and is on its way to the Philippines${status === "Air Transit" ? " by air (about 5 to 7 days)" : " by sea (about 3 to 5 weeks)"}.`,
    `Track it anytime: ${portal}/track?q=${encodeURIComponent(tn)}`,
  ]);
  if (status === "Malabon Warehouse" || status === "Arrived in Philippines" || status === "Ready for Release") return mail(`${tn} arrived in Malabon: your bill is ready`, [
    `Hi ${name}!`, "", `Your cargo ${tn} arrived at our Malabon warehouse 🎉`, "",
    ...(bill !== null ? [`Amount due: ${peso(bill)}`] : ["Your bill will be ready shortly."]),
    `See your bill and payment details: ${portal}/payments`,
    "Please pay before pickup or delivery, then upload your proof of payment in the portal.", "",
    "Pickup address:", malabonWarehouseAddress,
  ]);
  if (status === "Delivered") return mail(`${tn} delivered ✅ Thank you!`, [
    `Hi ${name}!`, "", `Your cargo ${tn} has been delivered / picked up. Thank you for shipping with KargoDoor PH!`, "",
    "Know someone who imports from China? Refer them and earn: " + `${portal}/refer`,
  ]);
  return null;
}

const statusKinds = ["China Warehouse", "Received at Warehouse", "Sea Transit", "Air Transit", "In Transit", "Malabon Warehouse", "Arrived in Philippines", "Ready for Release", "Delivered"];

async function log(db: D1Database, kind: string, refId: string, email: string | null, status: "sent" | "failed" | "skipped", error: string | null = null) {
  await db.prepare("INSERT OR IGNORE INTO customer_emails (id, kind, ref_id, email, status, error, created_at) VALUES (?,?,?,?,?,?,?)")
    .bind(randomUUID(), kind, refId, email, status, error, new Date().toISOString()).run();
}

export type RunResult = { sent: number; failed: number; skipped: number; expired: number; inactive: number };

/** One cron run. send is null when no RESEND_API_KEY: expiry and inactive still run, emails wait (for up to 3 days). */
export async function runCustomerUpdates(db: D1Database, send: SendEmail | null, now = new Date(), pause = (ms: number) => new Promise((r) => setTimeout(r, ms))): Promise<RunResult> {
  const result: RunResult = { sent: 0, failed: 0, skipped: 0, expired: 0, inactive: 0 };
  const iso = now.toISOString();
  const recent = new Date(now.getTime() - 3 * day).toISOString();
  const queue: { kind: string; refId: string; email: string | null; build: () => Email | null }[] = [];

  // 1. Day 30: approved bookings whose supplier never sent a courier number → Expired (shipment Cancelled).
  const stale = (await db.prepare(`SELECT b.id AS booking_id, s.id, s.tracking_number, s.cargo_item, s.cargo_description, c.full_name, c.email
      FROM bookings b JOIN shipments s ON s.id = b.shipment_id JOIN customers c ON c.id = s.customer_id
      WHERE b.status = 'Approved' AND b.expired_at IS NULL AND s.archived_at IS NULL AND s.status IN ${waitingSql}
        AND COALESCE(trim(s.supplier_waybill_number), '') = '' AND COALESCE(b.reopened_at, s.created_at) <= ?`).bind(new Date(now.getTime() - 30 * day).toISOString()).all<Row>()).results;
  for (const s of stale) {
    await db.batch([
      db.prepare("UPDATE bookings SET expired_at = ?, updated_at = ? WHERE id = ? AND expired_at IS NULL").bind(iso, iso, s.booking_id),
      db.prepare("UPDATE shipments SET status = 'Cancelled', tracking_remarks = 'Booking expired: no courier tracking number after 30 days', updated_at = ? WHERE id = ?").bind(iso, s.id),
    ]);
    result.expired++;
    if (s.email) queue.push({ kind: "expired", refId: String(s.booking_id), email: String(s.email), build: () => expiredEmail(s) });
  }

  // 2. 12 months with no shipment → Inactive (never deleted; signing in clears it).
  const yearAgo = new Date(now.getTime() - 365 * day).toISOString();
  const inactive = await db.prepare(`UPDATE customers SET inactive_at = ? WHERE inactive_at IS NULL AND archived_at IS NULL AND created_at <= ?
      AND NOT EXISTS (SELECT 1 FROM shipments s WHERE s.customer_id = customers.id AND s.created_at > ?)`).bind(iso, yearAgo, yearAgo).run();
  result.inactive = Number(inactive.meta.changes ?? 0);

  // 3. Booking emails.
  const bookings = (await db.prepare(`SELECT b.*, s.tracking_number, c.customer_code, c.mobile AS customer_mobile FROM bookings b
      LEFT JOIN shipments s ON s.id = b.shipment_id LEFT JOIN customers c ON c.id = b.customer_id
      WHERE b.email IS NOT NULL AND b.email != '' AND COALESCE(b.reviewed_at, b.created_at) >= ?
        AND NOT EXISTS (SELECT 1 FROM customer_emails e WHERE e.kind = 'booking:' || b.status AND e.ref_id = b.id)`).bind(recent).all<Row>()).results;
  for (const b of bookings) {
    const kind = `booking:${String(b.status)}`;
    const build = b.status === "New" ? () => bookingReceivedEmail(b)
      : b.status === "Approved" && b.customer_code ? () => bookingApprovedEmail(b, String(b.customer_code), str(b.customer_mobile) || str(b.phone))
        : b.status === "Declined" ? () => bookingDeclinedEmail(b) : null;
    if (build) queue.push({ kind, refId: String(b.id), email: String(b.email), build });
  }

  // 4. Day 3 courier reminder.
  const remind = (await db.prepare(`SELECT s.id, s.tracking_number, s.cargo_item, s.cargo_description, c.full_name, c.email FROM shipments s
      JOIN customers c ON c.id = s.customer_id JOIN bookings b ON b.shipment_id = s.id
      WHERE s.archived_at IS NULL AND s.status IN ${waitingSql} AND COALESCE(trim(s.supplier_waybill_number), '') = ''
        AND COALESCE(b.reopened_at, s.created_at) <= ? AND COALESCE(b.reopened_at, s.created_at) >= ? AND c.email IS NOT NULL AND c.email != ''
        AND NOT EXISTS (SELECT 1 FROM customer_emails e WHERE e.kind = 'courier-reminder' AND e.ref_id = s.id)`)
    .bind(new Date(now.getTime() - 3 * day).toISOString(), new Date(now.getTime() - 6 * day).toISOString()).all<Row>()).results;
  for (const s of remind) queue.push({ kind: "courier-reminder", refId: String(s.id), email: String(s.email), build: () => courierReminderEmail(s) });

  // 5. Shipment status emails (whatever page changed the status).
  const moved = (await db.prepare(`SELECT s.*, c.full_name, c.email FROM shipments s JOIN customers c ON c.id = s.customer_id
      WHERE s.archived_at IS NULL AND s.updated_at >= ? AND s.status IN ('${statusKinds.join("','")}')
        AND NOT EXISTS (SELECT 1 FROM customer_emails e WHERE e.kind = 'status:' || s.status AND e.ref_id = s.id)`).bind(recent).all<Row>()).results;
  for (const s of moved) {
    const kind = `status:${String(s.status)}`;
    if (!str(s.email)) { await log(db, kind, String(s.id), null, "skipped", "No email on file"); result.skipped++; continue; }
    const invoice = await db.prepare("SELECT total + other_charge AS total FROM invoices WHERE shipment_id = ? AND archived_at IS NULL ORDER BY created_at DESC LIMIT 1")
      .bind(s.id).first<{ total: number }>();
    queue.push({ kind, refId: String(s.id), email: String(s.email), build: () => statusEmail(s, invoice ? Number(invoice.total) : null) });
  }

  if (!send) return result;
  for (const item of queue.slice(0, perRun)) {
    const email = item.build();
    if (!email || !item.email) { await log(db, item.kind, item.refId, item.email, "skipped"); result.skipped++; continue; }
    // Claim the row first, so a second run at the same moment can't send the same email.
    const claim = await db.prepare("INSERT OR IGNORE INTO customer_emails (id, kind, ref_id, email, status, created_at) VALUES (?,?,?,?, 'sent', ?)")
      .bind(randomUUID(), item.kind, item.refId, item.email, new Date().toISOString()).run();
    if (!claim.meta.changes) continue;
    try {
      await send({ to: item.email, subject: email.subject, text: email.text, html: emailHtml(email.text) });
      result.sent++;
    } catch (error) {
      await db.prepare("UPDATE customer_emails SET status = 'failed', error = ? WHERE kind = ? AND ref_id = ?")
        .bind((error instanceof Error ? error.message : String(error)).slice(0, 300), item.kind, item.refId).run();
      result.failed++;
    }
    await pause(600);
  }
  return result;
}

/** Open bookings (waiting for us, or approved with no courier yet). Em: at most 2 per account. */
export async function openBookingCount(db: D1Database, customerId: string) {
  const row = await db.prepare(`SELECT COUNT(*) AS n FROM bookings b LEFT JOIN shipments s ON s.id = b.shipment_id
      WHERE b.customer_id = ? AND b.expired_at IS NULL AND (b.status = 'New'
        OR (b.status = 'Approved' AND s.archived_at IS NULL AND s.status IN ${waitingSql} AND COALESCE(trim(s.supplier_waybill_number), '') = ''))`)
    .bind(customerId).first<{ n: number }>();
  return Number(row?.n ?? 0);
}
export const maxOpenBookings = 2;

/** True when the client's last 2 finished bookings both expired: their next booking needs a person (Em, 2026-12-04). */
export async function lastTwoExpired(db: D1Database, customerId: string) {
  const rows = (await db.prepare("SELECT expired_at FROM bookings WHERE customer_id = ? AND status != 'New' ORDER BY created_at DESC LIMIT 2").bind(customerId).all<Row>()).results;
  return rows.length === 2 && rows.every((row) => row.expired_at);
}

/** Client reopens an expired booking in the portal: the shipment waits for the supplier again. */
export async function reopenBooking(db: D1Database, customerId: string, ref: string) {
  const b = await db.prepare(`SELECT b.id, b.shipment_id, b.service_type FROM bookings b JOIN shipments s ON s.id = b.shipment_id
      WHERE b.booking_ref = ? AND b.customer_id = ? AND b.expired_at IS NOT NULL AND s.status = 'Cancelled'`).bind(ref, customerId).first<Row>();
  if (!b) return false;
  const iso = new Date().toISOString();
  await db.batch([
    db.prepare("UPDATE bookings SET expired_at = NULL, reopened_at = ?, updated_at = ? WHERE id = ?").bind(iso, iso, b.id),
    db.prepare("UPDATE shipments SET status = ?, tracking_remarks = 'Reopened by the client', updated_at = ? WHERE id = ?")
      .bind(b.service_type === "Air Freight" ? "Pending Warehouse Receipt" : "Awaiting Supplier Dispatch", iso, b.shipment_id),
    db.prepare("DELETE FROM customer_emails WHERE (kind = 'expired' AND ref_id = ?) OR (kind = 'courier-reminder' AND ref_id = ?)").bind(b.id, b.shipment_id),
  ]);
  return true;
}
