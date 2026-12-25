// Worker entry: the OpenNext worker plus the runtime's EmailMessage class,
// which app code cannot import directly through the Next.js build.
import { EmailMessage } from "cloudflare:email";
import handler from "./.open-next/worker.js";
import type { D1Database } from "@cloudflare/workers-types";
import { runNudges } from "./lib/messenger/nudge";
import { messengerSend, type SocialEnv } from "./lib/admin/fb-social";
import { runLeadFollowupEmails } from "./lib/leads/lead-emails";
import { resendSender, type EmailEnv } from "./lib/admin/email-verification";
import { sendTeamEmail, type SendEmailBinding } from "./lib/leads/notify";
import { runSiteChecks } from "./lib/monitor/site-checks";
import { runWeeklyReport } from "./lib/monitor/weekly-report";
import { runStatusNotices, smsSender, type SmsEnv } from "./lib/notices/status-notices";

(globalThis as { __kdEmailMessage?: unknown }).__kdEmailMessage = EmailMessage;

// Cron (wrangler.jsonc triggers): the 20-hour Messenger nudge (lib/messenger/nudge.ts).
// It does nothing until it is turned on in Admin → FB Posts.
// Also the day 3 lead follow-up email (lib/leads/lead-emails.ts), and the shipment status
// emails and texts (lib/notices/status-notices.ts), off until Admin → Status Updates.
/** Copies of the website at other addresses. Google should only see kargodoorph.com. */
const OTHER_HOSTS = new Set(["www.kargodoorph.com", "kargodoor-ph.em-aguirreph.workers.dev"]);

export default {
  ...handler,
  async fetch(request: Request, env: unknown, ctx: unknown) {
    const url = new URL(request.url);
    // Page visits only: /api keeps answering everywhere, in case an outside service still uses an old address.
    if (OTHER_HOSTS.has(url.hostname) && (request.method === "GET" || request.method === "HEAD") && !url.pathname.startsWith("/api/"))
      return Response.redirect(`https://kargodoorph.com${url.pathname}${url.search}`, 301);
    return (handler as { fetch(request: Request, env: unknown, ctx: unknown): Promise<Response> }).fetch(request, env, ctx);
  },
  async scheduled(_event: unknown, env: SocialEnv & EmailEnv & SmsEnv & { ADMIN_DB: D1Database; LEAD_EMAIL?: SendEmailBinding; WORKER_SELF_REFERENCE: { fetch(url: string, init?: RequestInit): Promise<Response> } }, ctx: { waitUntil(p: Promise<unknown>): void }) {
    ctx.waitUntil(
      runNudges(env.ADMIN_DB, (pageId, psid, text, metadata) => messengerSend(env, pageId, psid, text, metadata))
        .then((r) => { if (r.sent || r.failed) console.log("messenger nudge", JSON.stringify(r)); })
        .catch((e) => console.error("messenger nudge", e)),
    );
    ctx.waitUntil(
      runStatusNotices(env.ADMIN_DB, resendSender(env), smsSender(env))
        .then((r) => { if (r.emails || r.texts || r.failed) console.log("status updates", JSON.stringify(r)); })
        .catch((e) => console.error("status updates", e)),
    );
    ctx.waitUntil(
      runLeadFollowupEmails(env.ADMIN_DB, resendSender(env))
        .then((r) => { if (r.sent || r.failed) console.log("lead follow-up emails", JSON.stringify(r)); })
        .catch((e) => console.error("lead follow-up emails", e)),
    );
    // Website checks and the Friday report (lib/monitor), emailed to KargoDoor only.
    const tellTeam = (subject: string, lines: string[]) => sendTeamEmail(resendSender(env), env.LEAD_EMAIL, subject, lines);
    // One after the other: the checks wait for the next run when the report goes out, to stay under the limit per run.
    ctx.waitUntil((async () => {
      const report = await runWeeklyReport(env.ADMIN_DB, tellTeam).catch((e) => { console.error("weekly report", e); return "failed" as const; });
      if (report === "sent" || report === "failed") return;
      const r = await runSiteChecks(env.ADMIN_DB, (url) => env.WORKER_SELF_REFERENCE.fetch(url, { redirect: "manual" }), tellTeam);
      if (r.problems || r.alerted) console.log("website checks", JSON.stringify(r));
    })().catch((e) => console.error("website checks", e)));
  },
};

export { DOQueueHandler, DOShardedTagCache, BucketCachePurge } from "./.open-next/worker.js";
