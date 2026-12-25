import type { SiteCheckSummary } from "@/lib/monitor/site-checks";
import type { WeeklyReportStatus } from "@/lib/monitor/weekly-report";
import { esc } from "./ui";

const manila = (value: string) => new Date(value).toLocaleString("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** The "Website checks" block at the bottom of Inquiry Sources. */
export function siteChecksSection(checks: SiteCheckSummary, report: WeeklyReportStatus | null = null): string {
  const status = !checks.ready ? "Website checks start after database update 0060 is applied."
    : !checks.lastChecked ? "The first check starts within 15 minutes."
    : `${checks.total - checks.waiting} of ${checks.total} addresses checked. Last check: ${manila(checks.lastChecked)}.`;
  const list = checks.problems.length
    ? `<div class="table"><table><thead><tr><th>Address</th><th>Problem</th><th>Since</th></tr></thead><tbody>${checks.problems.map((row) => `<tr><td><a href="${esc(row.url)}">${esc(row.url)}</a>${row.found_on && row.kind === "link" ? `<br><small>Linked from ${esc(row.found_on)}</small>` : ""}</td><td>${esc(row.problem)}</td><td>${row.failed_since ? manila(row.failed_since) : ""}</td></tr>`).join("")}</tbody></table></div>`
    : checks.lastChecked ? "<p><b>No problems found.</b></p>" : "";
  const friday = !report ? "The Friday report has not run yet."
    : report.state === "sent" ? `Last Friday report: sent ${manila(report.updated_at)}.`
    : report.state === "failed" ? `Last Friday report: <b>could not be sent</b> (${manila(report.updated_at)}). Tell Claude in the KargoDoor project.`
    : `Friday report: started ${manila(report.updated_at)}, not finished.`;
  return `<section><h2>Website checks</h2><p class="muted">${status}</p>${list}
    <p class="muted">Each page is checked about twice a day: it opens, Google is allowed to show it, and its links work. This does not show your Google ranking.</p>
    <p class="muted">${friday}</p></section>`;
}
