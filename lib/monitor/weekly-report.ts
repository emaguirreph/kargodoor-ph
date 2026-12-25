// The Friday report, emailed to KargoDoor at 9 AM Manila (Em, 2026-12-23).
// Counts only what is saved in admin. It never estimates Google rankings or visits.
// No Next.js imports, so it can be tested with node:sqlite.
import type { D1Database } from "@cloudflare/workers-types";
import { NOT_RECORDED, UNKNOWN_CHANNEL } from "@/lib/inquiry-source";
import { readSourceReport, type SourceRow } from "@/lib/admin/source-data";
import { missingCheckTable, readSiteChecks, type SiteCheckSummary, type TellTeam } from "./site-checks";

const HOUR = 3600_000, DAY = 24 * HOUR, MANILA = 8 * HOUR, MAX_ATTEMPTS = 6, STUCK = 30 * 60_000;
const iso = (ms: number) => new Date(ms).toISOString();
const peso = (centavos: number) => `₱${(centavos / 100).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const day = (ms: number) => new Date(ms).toLocaleDateString("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric" });

export type WeeklyFacts = { from: number; to: number; rows: SourceRow[]; total: SourceRow; before: SourceRow; waiting: { lead_code: string; full_name: string }[]; checks: SiteCheckSummary };

export function weeklyReportEmail(facts: WeeklyFacts): { subject: string; lines: string[] } {
  const { total, before, rows, waiting, checks } = facts;
  const unknown = rows.filter((row) => row.channel === UNKNOWN_CHANNEL || row.channel === NOT_RECORDED).reduce((sum, row) => sum + row.inquiries, 0);
  const todo = [
    ...(waiting.length ? [`Contact ${count(waiting.length, "lead")} nobody has contacted yet: ${waiting.slice(0, 5).map((lead) => `${lead.full_name} (${lead.lead_code})`).join(", ")}${waiting.length > 5 ? ` and ${waiting.length - 5} more` : ""}.`] : []),
    ...(checks.problems.length ? [`Send the website problems below to Claude to fix.`] : []),
    ...(total.inquiries >= 4 && unknown * 2 > total.inquiries ? ["More than half of the inquiries have no known source. Ask new customers how they found you, then set it on the lead."] : []),
  ];
  return {
    subject: `KargoDoor weekly report: ${count(total.inquiries, "inquiry", "inquiries")}, ${day(facts.from)} to ${day(facts.to - 1)}`,
    lines: [
      "TO DO", ...(todo.length ? todo.map((line) => `- ${line}`) : ["- Nothing urgent."]), "",
      "INQUIRIES THIS WEEK",
      `${total.inquiries} this week, ${before.inquiries} the week before.`,
      `${count(total.leads, "lead")}, ${count(total.bookings, "booking")}, ${count(total.signups, "sign-up")}.`, "",
      ...(rows.length ? ["WHERE THEY CAME FROM", ...rows.map((row) => `- ${row.channel}: ${row.inquiries}${row.shipments ? `, ${count(row.shipments, "shipment")}` : ""}${row.paid ? `, ${peso(row.paid)} paid` : ""}`), ""] : []),
      "WHAT THEY TURNED INTO SO FAR",
      `${count(total.quotations, "quotation")}, ${count(total.shipments, "shipment")}, ${peso(total.paid)} paid.`,
      "Only linked records are counted, so this can be lower than your total sales.", "",
      "WEBSITE",
      ...(!checks.ready || !checks.lastChecked ? ["Not checked yet."] : checks.problems.length ? checks.problems.map((row) => `- ${row.url}: ${row.problem}`) : [`${checks.total - checks.waiting} addresses checked, no problems.`]), "",
      "WhatsApp and Viber chats are counted only when you tap Add inquiry in Leads. Messenger chats too, unless saving them to Leads is turned on in FB Posts.",
      "Full report: https://kargodoorph.com/admin/inquiry-sources?days=7",
    ],
  };
}

/** The seven days before today, Friday to Thursday, Manila time. */
export async function readWeeklyFacts(db: D1Database, now: number): Promise<WeeklyFacts> {
  const to = Math.floor((now + MANILA) / DAY) * DAY - MANILA, from = to - 7 * DAY;
  const [week, last] = [await readSourceReport(db, iso(from), iso(to)), await readSourceReport(db, iso(from - 7 * DAY), iso(from))];
  const waiting = (await db.prepare("SELECT lead_code, full_name FROM leads WHERE contacted_status='No' AND sales_status='New' AND lead_status='Active' AND archived_at IS NULL AND upper(full_name) NOT LIKE 'TEST%' ORDER BY created_at DESC")
    .all<{ lead_code: string; full_name: string }>()).results;
  return { from, to, rows: week.rows, total: week.total, before: last.total, waiting, checks: await readSiteChecks(db) };
}

export async function runWeeklyReport(db: D1Database, tell: TellTeam, now = Date.now()): Promise<"sent" | "not due" | "done" | "no table"> {
  const local = new Date(now + MANILA);
  if (local.getUTCDay() !== 5 || local.getUTCHours() < 9 || local.getUTCHours() >= 20) return "not due";
  const week = local.toISOString().slice(0, 10);
  try {
    // Claim first, so two overlapping runs never send twice. A run that was cut off is tried again after 30 minutes.
    const claim = await db.prepare(`INSERT INTO weekly_reports (week,state,updated_at) VALUES (?,'sending',?)
      ON CONFLICT(week) DO UPDATE SET state='sending', attempts=attempts+1, updated_at=excluded.updated_at WHERE attempts<? AND (state='failed' OR (state='sending' AND weekly_reports.updated_at<?)) RETURNING week`).bind(week, iso(now), MAX_ATTEMPTS, iso(now - STUCK)).first();
    if (!claim) return "done";
  } catch (error) {
    if (missingCheckTable(error)) return "no table";
    throw error;
  }
  const finish = (state: "sent" | "failed") => db.prepare("UPDATE weekly_reports SET state=?, updated_at=? WHERE week=?").bind(state, iso(now), week).run();
  try {
    const { subject, lines } = weeklyReportEmail(await readWeeklyFacts(db, now));
    await tell(subject, lines);
  } catch (error) {
    await finish("failed");
    throw error;
  }
  await finish("sent");
  return "sent";
}

export type WeeklyReportStatus = { week: string; state: "sending" | "sent" | "failed"; updated_at: string };
/** The latest Friday report, so a report that did not go out shows in admin. */
export async function readWeeklyReportStatus(db: D1Database): Promise<WeeklyReportStatus | null> {
  return db.prepare("SELECT week, state, updated_at FROM weekly_reports ORDER BY week DESC LIMIT 1").first<WeeklyReportStatus>()
    .catch((error) => { if (!missingCheckTable(error)) throw error; return null; });
}
