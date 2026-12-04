import { getCloudflareContext } from "@opennextjs/cloudflare";
import type { D1Database } from "@cloudflare/workers-types";
import { createHash, timingSafeEqual } from "node:crypto";
import { resendSender, type EmailEnv } from "@/lib/admin/email-verification";
import { runCustomerUpdates } from "@/lib/customer/updates";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Env = EmailEnv & { ADMIN_DB: D1Database; ADMIN_CSRF_SECRET?: string };
const digest = (value: string) => createHash("sha256").update(value).digest();

/** Called only by the Cloudflare cron (custom-worker.ts), which signs the call with the admin secret. */
export async function POST(request: Request) {
  const { env } = await getCloudflareContext();
  const e = env as unknown as Env;
  const given = request.headers.get("x-kd-cron") ?? "";
  if (!e.ADMIN_CSRF_SECRET || !timingSafeEqual(digest(given), digest(`cron:${e.ADMIN_CSRF_SECRET}`)))
    return new Response("Not found", { status: 404 });
  const result = await runCustomerUpdates(e.ADMIN_DB, e.RESEND_API_KEY ? resendSender(e) : null);
  return Response.json(result, { headers: { "Cache-Control": "no-store" } });
}
