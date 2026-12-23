import { getCloudflareContext } from "@opennextjs/cloudflare";
import { handleWebhook, validSignature, type WebhookPayload } from "@/lib/messenger/auto-reply";
import { d1ReplyStore } from "@/lib/messenger/d1-store";
import { saveMessengerLead, stopFollowups } from "@/lib/messenger/leads";
import { OWN_METADATA, REPLY_DELAY_MS } from "@/lib/messenger/keyword-replies";
import { messengerName, messengerSend, type SocialEnv } from "@/lib/admin/fb-social";

// Meta Messenger webhook for keyword auto-replies (2026-12-05) and new chats into Leads (2026-12-23).
// Meta app > Webhooks > Page: Callback URL https://kargodoorph.com/api/messenger/webhook,
// Verify token = the MESSENGER_VERIFY_TOKEN Worker secret, fields: messages, message_echoes.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Env = SocialEnv & { MESSENGER_VERIFY_TOKEN?: string };
const text = (body: string, status = 200) => new Response(body, { status, headers: { "Content-Type": "text/plain", "Cache-Control": "no-store" } });

// Meta checks the callback URL once when Em saves it in the Meta app.
export async function GET(request: Request) {
  const { env: cf } = await getCloudflareContext();
  const env = cf as unknown as Env;
  const url = new URL(request.url);
  const token = env.MESSENGER_VERIFY_TOKEN ?? "";
  if (url.searchParams.get("hub.mode") === "subscribe" && token.length >= 16 && url.searchParams.get("hub.verify_token") === token) {
    return text(url.searchParams.get("hub.challenge") ?? "");
  }
  return text("Forbidden", 403);
}

export async function POST(request: Request) {
  const { env: cf, ctx } = await getCloudflareContext();
  const env = cf as unknown as Env;
  const raw = await request.text();
  // Only Meta can sign with our app secret; anything else is dropped.
  if (!(await validSignature(raw, request.headers.get("x-hub-signature-256"), env.FB_APP_SECRET ?? ""))) return text("Bad signature", 401);
  let payload: WebhookPayload;
  try { payload = JSON.parse(raw) as WebhookPayload; } catch { return text("Bad JSON", 400); }
  // Answer Meta at once (it retries slow webhooks); the replies go out in the background.
  ctx.waitUntil(handleWebhook(payload, {
    store: d1ReplyStore(env.ADMIN_DB),
    send: (pageId, psid, body) => messengerSend(env, pageId, psid, body, OWN_METADATA),
    appId: env.FB_APP_ID,
    saveLead: (message) => saveMessengerLead(env.ADMIN_DB, message, (pageId, psid) => messengerName(env, pageId, psid)),
    stop: (pageId, psid, at) => stopFollowups(env.ADMIN_DB, pageId, psid, at),
    wait: () => new Promise((resolve) => setTimeout(resolve, REPLY_DELAY_MS)),
  }).then((outcomes) => {
    for (const o of outcomes) if (o.action.startsWith("error")) console.error("messenger webhook", o.action);
  }).catch((e) => console.error("messenger webhook", e)));
  return text("EVENT_RECEIVED");
}
