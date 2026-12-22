// Automatic customer updates per shipment status (Em, 2026-12-22). The cron (custom-worker.ts)
// looks at each shipment's current status, so every way of changing a status is covered.
// No Cloudflare or Next.js imports, so it can be tested with node:sqlite.
import type { D1Database } from "@cloudflare/workers-types";
import type { SendEmail } from "@/lib/admin/email-verification";
import { notificationKeyFor } from "@/lib/admin/customer-messages";
import { arrivalWindow, formatArrivalWindow } from "@/lib/admin/arrival-window";
import { cargoItemSql } from "@/lib/admin/shipment-cargo";
import { readShipmentBilling } from "@/lib/admin/shipment-payment";
import { isStatusStage, smsStages, stageRank, statusEmail, statusSms, type StatusNoticeInput, type StatusStage } from "./status-messages";

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
/** Time to fix a wrong tap before the customer hears about it. */
export const WAIT_MINUTES = 15;
/** Only send between these Manila hours (8:00 AM to 7:59 PM). */
const FIRST_HOUR = 8, LAST_HOUR = 19;
/** An update that could not go out within this time is dropped instead of sent late. */
const LATEST_DAYS = 3, HELD_DAYS = 30;
const MAX_PER_RUN = 8, MAX_EMAIL_ATTEMPTS = 3;
/** Resend's free plan allows 100 emails a day: 60 for leads, 30 here, the rest for sign-in codes. */
export const MAX_STATUS_EMAILS_PER_DAY = 30;
export const STATUS_EMAIL_FROM = "KargoDoor PH <hello@kargodoorph.com>";
export const STATUS_EMAIL_REPLY_TO = "kargodoorph@gmail.com";

export type SendSms = (number: string, message: string) => Promise<void>;
export type SmsEnv = { TEXTBEE_API_KEY?: string; TEXTBEE_DEVICE_ID?: string; SEMAPHORE_API_KEY?: string; SEMAPHORE_SENDER?: string };
export type NoticeSettings = { email: boolean; sms: boolean };
export type NoticeRow = {
  shipment_id: string; stage: string; state: string; noticed_at: string;
  email_status: string | null; email_attempts: number; email_at: string | null;
  sms_status: string | null; sms_at: string | null; detail: string | null;
};

export const missingNoticeTable = (error: unknown) => /no such table/i.test(String((error as Error)?.message ?? error));
const iso = (ms: number) => new Date(ms).toISOString();
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 300);

/** Philippine mobile as 639XXXXXXXXX, or null when it can't get a text. */
export function smsNumber(mobile: unknown): string | null {
  const digits = String(mobile ?? "").replace(/\D/g, "");
  const match = /^(?:63|0)?(9\d{9})$/.exec(digits);
  return match ? `63${match[1]}` : null;
}
const validEmail = (value: unknown) => {
  const email = String(value ?? "").trim().toLowerCase();
  return /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(email) ? email : null;
};

export function semaphoreSender(env: SmsEnv, fetcher: typeof fetch = fetch): SendSms {
  return async (number, message) => {
    if (!env.SEMAPHORE_API_KEY) throw new Error("Texts are not set up yet. Add the SEMAPHORE_API_KEY secret in Cloudflare first.");
    const response = await fetcher("https://api.semaphore.co/api/v4/messages", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ apikey: env.SEMAPHORE_API_KEY, number, message, sendername: env.SEMAPHORE_SENDER || "KargoDoorPH" }).toString(),
    });
    const reply = await response.text().catch(() => "");
    // Semaphore can answer 200 with a list of problems; only a message_id means it was accepted.
    let accepted = false;
    try { const data = JSON.parse(reply); accepted = response.ok && Array.isArray(data) && Boolean(data[0]?.message_id); } catch { /* not JSON */ }
    if (!accepted) throw new Error(`The text could not be sent (${response.status}). ${reply.slice(0, 200)}`.trim());
  };
}

/** textbee sends through Em's own Android phone and SIM. Accepted means queued on the phone, not delivered. */
export function textbeeSender(env: SmsEnv, fetcher: typeof fetch = fetch): SendSms {
  return async (number, message) => {
    if (!env.TEXTBEE_API_KEY) throw new Error("Texts are not set up yet. Add the TEXTBEE_API_KEY secret in Cloudflare first.");
    const response = await fetcher("https://api.textbee.dev/api/v1/gateway/send-sms", {
      method: "POST",
      headers: { "x-api-key": env.TEXTBEE_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ recipients: [`+${number}`], message, ...(env.TEXTBEE_DEVICE_ID ? { deviceId: env.TEXTBEE_DEVICE_ID } : {}) }),
    });
    const reply = await response.text().catch(() => "");
    let accepted = false;
    try { accepted = response.ok && Boolean(JSON.parse(reply)?.data?.smsBatchId); } catch { /* not JSON */ }
    if (!accepted) throw new Error(`The text could not be sent (${response.status}). ${reply.slice(0, 200)}`.trim());
  };
}

/** Semaphore when its key is set, otherwise textbee; so moving to Semaphore later is one new secret. */
export const smsProvider = (env: SmsEnv) => env.SEMAPHORE_API_KEY ? "Semaphore" : env.TEXTBEE_API_KEY ? "textbee" : null;
export const smsSender = (env: SmsEnv, fetcher: typeof fetch = fetch): SendSms =>
  smsProvider(env) === "Semaphore" ? semaphoreSender(env, fetcher) : textbeeSender(env, fetcher);

export async function noticeSettings(db: D1Database): Promise<NoticeSettings> {
  const rows = (await db.prepare("SELECT key,value FROM status_notice_settings").all<{ key: string; value: string }>()).results;
  const on = (key: string) => rows.some((row) => row.key === key && row.value === "on");
  return { email: on("email"), sms: on("sms") };
}

export async function setNoticeSetting(db: D1Database, key: "email" | "sms", on: boolean, now = Date.now()) {
  // Turning on starts from today's statuses: nobody is messaged about where their cargo already is.
  if (on) {
    const current = await noticeSettings(db);
    if (!current.email && !current.sms) await noticeChanges(db, false, now);
  }
  await db.prepare("INSERT INTO status_notice_settings (key,value,updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at")
    .bind(key, on ? "on" : "off", iso(now)).run();
}

/** Records each shipment's current stage the first time it is seen there. */
async function noticeChanges(db: D1Database, sending: boolean, now: number) {
  const shipments = (await db.prepare("SELECT id,status,service_type,archived_at FROM shipments").all<{ id: string; status: string; service_type: string; archived_at: string | null }>()).results;
  const rows = (await db.prepare("SELECT shipment_id,stage,state FROM status_notices").all<{ shipment_id: string; stage: string; state: string }>()).results;
  const byShipment = new Map<string, { stage: string; state: string }[]>();
  for (const row of rows) byShipment.set(row.shipment_id, [...(byShipment.get(row.shipment_id) ?? []), row]);

  const statements = [];
  const put = db.prepare(`INSERT INTO status_notices (shipment_id,stage,state,noticed_at) VALUES (?,?,?,?)
    ON CONFLICT(shipment_id,stage) DO UPDATE SET state=excluded.state,noticed_at=excluded.noticed_at WHERE status_notices.state='superseded'`);
  for (const shipment of shipments) {
    const seen = byShipment.get(shipment.id) ?? [];
    const stage = notificationKeyFor(shipment.status, shipment.service_type);
    const stop = !sending || shipment.archived_at || !isStatusStage(stage);
    // Drop an unsent update when the status moved on, the shipment closed, or sending is off.
    for (const row of seen) if (row.state === "waiting" && (stop || row.stage !== stage))
      statements.push(db.prepare("UPDATE status_notices SET state=? WHERE shipment_id=? AND stage=? AND state='waiting'")
        .bind(row.stage === stage ? "baseline" : "superseded", shipment.id, row.stage));
    if (!isStatusStage(stage)) continue;
    const current = seen.find((row) => row.stage === stage);
    if (current && current.state !== "superseded") continue;
    const told = seen.filter((row) => row.state !== "superseded" && row.state !== "waiting");
    const backwards = told.some((row) => stageRank(row.stage) >= stageRank(stage));
    // An old shipment typed in as already Delivered is record keeping, not news.
    const oldRecord = stage === "delivered" && !seen.length;
    statements.push(put.bind(shipment.id, stage, stop || backwards || oldRecord ? "baseline" : "waiting", iso(now)));
  }
  for (let i = 0; i < statements.length; i += 50) await db.batch(statements.slice(i, i + 50));
}

type ShipmentRow = Record<string, unknown> & { shipping_charge?: unknown; id: string; full_name: string; email: string | null; mobile: string | null };

async function readShipment(db: D1Database, id: string) {
  return db.prepare(`SELECT s.*, c.full_name, c.email, c.mobile, c.customer_code, ${cargoItemSql} AS item
    FROM shipments s JOIN customers c ON c.id=s.customer_id LEFT JOIN quotations q ON q.id=s.source_quotation_id WHERE s.id=?`).bind(id).first<ShipmentRow>();
}

async function noticeInput(db: D1Database, row: ShipmentRow): Promise<{ input: StatusNoticeInput; hold: string | null; paid: number }> {
  const billing = await readShipmentBilling(db, row.id, row);
  const balance = Math.max(billing.total - billing.paid, 0);
  const fullyPaid = billing.status === "Paid" || (Boolean(billing.invoiceId) && balance === 0 && billing.paid > 0);
  const window = arrivalWindow(row.service_type, row.warehouse_received_date);
  const measured = Boolean(row.verified_cbm || row.verified_weight_kg);
  // Never bill a customer an amount that is missing or can still change.
  const hold = fullyPaid ? null
    : !(Number(row.shipping_charge) > 0) || balance <= 0 ? "Waiting for the shipping fee."
      : !measured && !billing.paid ? "Waiting for the verified CBM or weight, so the balance is final." : null;
  return {
    hold, paid: billing.paid,
    input: {
      customerName: row.full_name, tracking: row.tracking_number, cargoCode: row.cargo_code || row.customer_code, item: row.item,
      quantity: row.package_quantity, grossDimensions: row.gross_dimensions, service: row.service_type, warehouse: row.china_warehouse,
      received: row.warehouse_received_date, eta: row.estimated_arrival || (window ? `${formatArrivalWindow(window)} (estimate)` : null),
      declaredCbm: row.cbm, declaredWeight: row.weight_kg, verifiedCbm: row.verified_cbm, verifiedWeight: row.verified_weight_kg,
      shippingCharge: row.shipping_charge, deliveryCharge: row.delivery_charge, balance, fullyPaid,
    },
  };
}

export type RunResult = { emails: number; texts: number; failed: number; skipped?: string };

export async function runStatusNotices(db: D1Database, sendEmail: SendEmail, sendSms: SendSms, now = Date.now()): Promise<RunResult> {
  const result: RunResult = { emails: 0, texts: 0, failed: 0 };
  let settings: NoticeSettings;
  try { settings = await noticeSettings(db); } catch (error) {
    if (missingNoticeTable(error)) return { ...result, skipped: "no tables" };
    throw error;
  }
  const sending = settings.email || settings.sms;
  await noticeChanges(db, sending, now);
  if (!sending) return { ...result, skipped: "off" };
  await db.prepare("UPDATE status_notices SET state='expired' WHERE state='waiting' AND noticed_at < CASE WHEN stage='malabon-warehouse' AND email_status IS NULL AND sms_status IS NULL THEN ? ELSE ? END")
    .bind(iso(now - HELD_DAYS * DAY), iso(now - LATEST_DAYS * DAY)).run();
  const hour = new Date(now + 8 * HOUR).getUTCHours();
  if (hour < FIRST_HOUR || hour > LAST_HOUR) return { ...result, skipped: "night" };

  let room = MAX_STATUS_EMAILS_PER_DAY - Number((await db.prepare("SELECT COUNT(*) AS n FROM status_notices WHERE email_status='sent' AND email_at>=?").bind(iso(now - DAY)).first<{ n: number }>())?.n ?? 0);
  // Held bills go last, so they never block newer updates.
  const due = (await db.prepare("SELECT * FROM status_notices WHERE state='waiting' AND noticed_at<=? ORDER BY detail IS NOT NULL, noticed_at LIMIT ?")
    .bind(iso(now - WAIT_MINUTES * MINUTE), MAX_PER_RUN).all<NoticeRow>()).results;

  for (const notice of due) {
    const stage = notice.stage as StatusStage;
    const where = "WHERE shipment_id=? AND stage=?", keys = [notice.shipment_id, stage];
    const row = await readShipment(db, notice.shipment_id);
    // The status may have changed since this run started.
    if (!row || row.archived_at || notificationKeyFor(row.status, row.service_type) !== stage) continue;
    const { input, hold } = await noticeInput(db, row);
    if (stage === "malabon-warehouse" && hold) {
      if (notice.detail !== hold) await db.prepare(`UPDATE status_notices SET detail=? ${where}`).bind(hold, ...keys).run();
      continue;
    }

    let email = notice.email_status, sms = notice.sms_status, attempts = notice.email_attempts, detail: string | null = null;
    const address = validEmail(row.email), number = smsNumber(row.mobile);
    if (email === null || email === "failed") {
      if (!settings.email) email = "off";
      else if (!address) email = "none";
      else if (attempts < MAX_EMAIL_ATTEMPTS) {
        if (room <= 0) continue;
        // Claim first so two overlapping runs never send twice.
        const claim = await db.prepare(`UPDATE status_notices SET email_status='sending',email_attempts=email_attempts+1,email_at=? ${where} AND state='waiting' AND email_attempts=? AND (email_status IS NULL OR email_status='failed')`)
          .bind(iso(now), ...keys, attempts).run();
        if (!(claim.meta?.changes ?? 0)) continue;
        attempts++;
        try {
          await sendEmail({ to: address, from: STATUS_EMAIL_FROM, replyTo: STATUS_EMAIL_REPLY_TO, ...statusEmail(stage, input) });
          email = "sent"; result.emails++; room--;
        } catch (error) { email = "failed"; detail = errorText(error); result.failed++; }
      }
      await db.prepare(`UPDATE status_notices SET email_status=?,detail=? ${where}`).bind(email, detail, ...keys).run();
    }
    if (email === "sending" || (email === "failed" && attempts < MAX_EMAIL_ATTEMPTS)) continue;

    if (sms === null) {
      const message = settings.sms ? statusSms(stage, input, email === "sent") : null;
      if (!smsStages.includes(stage) || !settings.sms) sms = "off";
      else if (!number || !message) sms = "none";
      else {
        const claim = await db.prepare(`UPDATE status_notices SET sms_status='sending',sms_at=? ${where} AND state='waiting' AND sms_status IS NULL`).bind(iso(now), ...keys).run();
        if (!(claim.meta?.changes ?? 0)) continue;
        // Not retried: a text that timed out may still have gone out, and each one is paid.
        try { await sendSms(number, message); sms = "sent"; result.texts++; }
        catch (error) { sms = "failed"; detail = errorText(error); result.failed++; }
      }
    }
    await db.prepare(`UPDATE status_notices SET state='done',sms_status=?,detail=? ${where}`).bind(sms, detail, ...keys).run();
  }
  return result;
}

export type NotificationContact = {
  /** Current status as a notification key. */
  stage: string; tracking: string; email: string | null; number: string | null;
  balance: number; paid: number; fullyPaid: boolean; hold: string | null;
  /** The Malabon message with what is really still owed. */
  malabon: string;
};

/** Who a shipment's notifications go to, and what the customer still owes. Null when missing or archived. */
export async function notificationContact(db: D1Database, shipmentId: string): Promise<NotificationContact | null> {
  const row = await readShipment(db, shipmentId);
  if (!row || row.archived_at) return null;
  const { input, hold, paid } = await noticeInput(db, row);
  return {
    stage: notificationKeyFor(row.status, row.service_type) ?? "", tracking: String(row.tracking_number ?? "").trim(),
    email: validEmail(row.email), number: smsNumber(row.mobile), balance: input.balance, paid, fullyPaid: input.fullyPaid, hold,
    malabon: hold ? "" : statusEmail("malabon-warehouse", input).text,
  };
}

/** An email sent by hand counts as this status's update, so the automatic one does not repeat it. */
export async function markEmailedByHand(db: D1Database, shipmentId: string, stage: string, now = Date.now()) {
  try {
    await db.prepare(`INSERT INTO status_notices (shipment_id,stage,state,noticed_at,email_status,email_attempts,email_at) VALUES (?,?,'done',?,'sent',1,?)
      ON CONFLICT(shipment_id,stage) DO UPDATE SET state='done',email_status='sent',email_at=excluded.email_at,detail=NULL`)
      .bind(shipmentId, stage, iso(now), iso(now)).run();
  } catch (error) { if (!missingNoticeTable(error)) throw error; }
}

/** Everything recorded for one shipment, in journey order. Null before migration 0058. */
export async function shipmentNotices(db: D1Database, shipmentId: string): Promise<NoticeRow[] | null> {
  try {
    const rows = (await db.prepare("SELECT * FROM status_notices WHERE shipment_id=?").bind(shipmentId).all<NoticeRow>()).results;
    return rows.sort((a, b) => stageRank(a.stage) - stageRank(b.stage));
  } catch (error) {
    if (missingNoticeTable(error)) return null;
    throw error;
  }
}
