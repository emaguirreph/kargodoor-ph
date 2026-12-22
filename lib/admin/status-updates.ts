import type { D1Database } from "@cloudflare/workers-types";
import { stageLabels, isStatusStage } from "../notices/status-messages";
import { shipmentNotices, WAIT_MINUTES, type NoticeRow } from "../notices/status-notices";
import { esc } from "./ui";

const manila = (value: string | null) => value
  ? new Date(value).toLocaleString("en-US", { timeZone: "Asia/Manila", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "";
const channel = (status: string | null, at: string | null) => ({
  sent: `✅ Sent ${manila(at)}`, failed: "❌ Failed, please message them yourself", sending: "⚠️ Not confirmed, please check with the customer",
  none: "No contact saved", off: "Not used",
})[status ?? ""] ?? "Not yet";
const stageName = (stage: string) => isStatusStage(stage) ? stageLabels[stage] : stage;
const stateNote = (row: NoticeRow) => row.state === "waiting"
  ? row.detail ? `⏸ ${row.detail}` : `Waiting ${WAIT_MINUTES} minutes, then sends between 8:00 AM and 8:00 PM`
  : row.state === "expired" ? "Not sent: it was too late to be useful" : row.detail ?? "";
const noticeCells = (row: NoticeRow) =>
  `<td>${esc(stageName(row.stage))}</td><td>${esc(channel(row.email_status, row.email_at))}</td><td>${esc(channel(row.sms_status, row.sms_at))}</td><td>${esc(stateNote(row))}</td>`;

/** The "Automatic updates" card on a shipment page. Empty until something is waiting or was sent. */
export async function shipmentNoticesCard(db: D1Database, shipmentId: string): Promise<string> {
  const rows = (await shipmentNotices(db, shipmentId))?.filter((row) => !["baseline", "superseded"].includes(row.state)) ?? [];
  return rows.length ? `<section><h2>Automatic updates</h2><div style="overflow-x:auto"><table><thead><tr><th>Status</th><th>Email</th><th>Text</th><th>Note</th></tr></thead><tbody>${rows.map((row) => `<tr>${noticeCells(row)}</tr>`).join("")}</tbody></table></div></section>` : "";
}
