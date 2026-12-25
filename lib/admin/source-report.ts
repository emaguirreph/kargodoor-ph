// Admin > Marketing > Inquiry Sources. The counting is in source-data.ts.
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { readSiteChecks } from "@/lib/monitor/site-checks";
import { readWeeklyReportStatus } from "@/lib/monitor/weekly-report";
import { siteChecksSection } from "./site-checks-section";
import { compactListCss } from "./compact-list";
import { AdminError, authenticate, canMutateAdmin, isRestrictedStaff, type AdminEnv } from "./security";
import { readSourceReport, type SourceRow } from "./source-data";
import { esc, page, pesos } from "./ui";

export { readSourceReport };
export const sourceReportPath = "/admin/inquiry-sources";
const DAY = 24 * 3600_000;

const periods = [7, 30, 90] as const;

export async function sourceReportPage(request: Request, envOverride?: AdminEnv): Promise<Response> {
  try {
    const env = envOverride ?? ((await getCloudflareContext()).env as unknown as AdminEnv);
    const user = await authenticate(request, env);
    if (isRestrictedStaff(user)) throw new AdminError("This account can access only Quotations and Expenses.", 403);
    const asked = Number(new URL(request.url).searchParams.get("days") ?? 30);
    const days = periods.find((n) => n === asked) ?? 30, now = Date.now();
    const { rows, total, ready } = await readSourceReport(env.ADMIN_DB, new Date(now - days * DAY).toISOString(), new Date(now + 60_000).toISOString());
    const checks = await readSiteChecks(env.ADMIN_DB), report = await readWeeklyReportStatus(env.ADMIN_DB);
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
      </ul></section>
      ${siteChecksSection(checks, report)}</div>`, user.name, 200, {}, canMutateAdmin(user));
  } catch (error) {
    if (!(error instanceof AdminError)) console.error("Inquiry sources", error);
    const err = error instanceof AdminError ? error : new AdminError("Inquiry sources are unavailable.", 500);
    return page("Inquiry Sources", `<p class="notice">${esc(err.message)}</p>`, "", err.status);
  }
}
