// Worker entry: the OpenNext worker plus the runtime's EmailMessage class,
// which app code cannot import directly through the Next.js build, and the
// cron that sends customer emails and closes stale bookings (every 15 minutes).
import { EmailMessage } from "cloudflare:email";
import handler from "./.open-next/worker.js";

(globalThis as { __kdEmailMessage?: unknown }).__kdEmailMessage = EmailMessage;

type CronEnv = { ADMIN_ORIGIN?: string; ADMIN_CSRF_SECRET?: string };
type Ctx = { waitUntil(promise: Promise<unknown>): void };

export default {
  ...handler,
  async scheduled(_event: unknown, env: CronEnv, ctx: Ctx) {
    if (!env.ADMIN_CSRF_SECRET) return;
    const origin = (env.ADMIN_ORIGIN || "https://kargodoorph.com").replace(/\/$/, "");
    const request = new Request(`${origin}/api/cron/customer-updates`, { method: "POST", headers: { "x-kd-cron": `cron:${env.ADMIN_CSRF_SECRET}` } });
    const response = await (handler as unknown as { fetch(r: Request, e: unknown, c: Ctx): Promise<Response> }).fetch(request, env, ctx);
    if (!response.ok) console.error("Customer updates cron failed", response.status);
  },
};

export { DOQueueHandler, DOShardedTagCache, BucketCachePurge } from "./.open-next/worker.js";
