// Worker entry: the OpenNext worker plus the runtime's EmailMessage class,
// which app code cannot import directly through the Next.js build.
import { EmailMessage } from "cloudflare:email";
import handler from "./.open-next/worker.js";
import type { D1Database } from "@cloudflare/workers-types";
import { runNudges } from "./lib/messenger/nudge";
import { messengerSend, type SocialEnv } from "./lib/admin/fb-social";
import { runLeadFollowupEmails } from "./lib/leads/lead-emails";
import { resendSender, type EmailEnv } from "./lib/admin/email-verification";

(globalThis as { __kdEmailMessage?: unknown }).__kdEmailMessage = EmailMessage;

// Cron (wrangler.jsonc triggers): the 20-hour Messenger nudge (lib/messenger/nudge.ts).
// It does nothing until it is turned on in Admin → FB Posts.
// Also the day 3 lead follow-up email (lib/leads/lead-emails.ts).
export default {
  ...handler,
  async scheduled(_event: unknown, env: SocialEnv & EmailEnv & { ADMIN_DB: D1Database }, ctx: { waitUntil(p: Promise<unknown>): void }) {
    ctx.waitUntil(
      runNudges(env.ADMIN_DB, (pageId, psid, text, metadata) => messengerSend(env, pageId, psid, text, metadata))
        .then((r) => { if (r.sent || r.failed) console.log("messenger nudge", JSON.stringify(r)); })
        .catch((e) => console.error("messenger nudge", e)),
    );
    ctx.waitUntil(
      runLeadFollowupEmails(env.ADMIN_DB, resendSender(env))
        .then((r) => { if (r.sent || r.failed) console.log("lead follow-up emails", JSON.stringify(r)); })
        .catch((e) => console.error("lead follow-up emails", e)),
    );
  },
};

export { DOQueueHandler, DOShardedTagCache, BucketCachePurge } from "./.open-next/worker.js";
