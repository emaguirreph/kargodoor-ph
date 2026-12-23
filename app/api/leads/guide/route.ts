import { getCloudflareContext } from "@opennextjs/cloudflare";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { AdminEnv } from "@/lib/admin/security";
import { saveInquirySource } from "@/lib/admin/inquiry-source";
import { resendSender, type EmailEnv } from "@/lib/admin/email-verification";
import { GUIDE_SOURCE, GUIDE_TIMING } from "@/lib/landed-cost-guide";
import { sendInquiryEmail } from "@/lib/leads/lead-emails";
import { sendGuideAlert } from "@/lib/leads/notify";

export const runtime = "nodejs";

const guideInput = z.object({
  fullName: z.string().trim().min(1).max(160),
  phone: z.string().trim().regex(/^[+\d() .-]{7,40}$/),
  email: z.string().trim().max(254).email(),
  item: z.string().trim().min(1).max(200),
  timing: z.enum(GUIDE_TIMING),
  consent: z.literal(true),
  /** Hidden box that only bots fill in. */
  website: z.literal("").optional(),
}).strict();

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
// Notes are split on "·" by the admin Leads page, so keep customer text from adding its own.
const clean = (value: string) => value.replace(/[·\r\n]+/g, " ").replace(/\s+/g, " ").trim();

export async function POST(request: Request) {
  try {
    if (!request.headers.get("content-type")?.toLowerCase().includes("application/json")) return json({ error: "Unsupported form format." }, 415);
    const parsed = guideInput.safeParse(await request.json());
    if (!parsed.success) return json({ error: "Please check your name, mobile number and email, and fill in all the boxes." }, 400);
    const input = parsed.data, email = input.email.toLowerCase();
    const { env: cf, ctx } = await getCloudflareContext();
    const db = (cf as unknown as AdminEnv).ADMIN_DB;
    const now = new Date();
    // Someone who asks for the guide again gets it, without a second lead.
    const again = await db.prepare("SELECT id FROM leads WHERE lower(email)=? AND source=? AND created_at>=? LIMIT 1")
      .bind(email, GUIDE_SOURCE, new Date(now.getTime() - 30 * 86_400_000).toISOString()).first();
    if (again) return json({ ok: true });
    const codes = (await db.prepare("SELECT lead_code FROM leads WHERE lead_code LIKE 'KD-LEAD-%'").all<{ lead_code: string }>()).results;
    const next = codes.reduce((max, row) => Math.max(max, Number(String(row.lead_code).replace("KD-LEAD-", "")) || 0), 0) + 1;
    const leadCode = `KD-LEAD-${String(next).padStart(6, "0")}`, leadId = randomUUID();
    const notes = ["LANDED COST GUIDE (no shipping size yet)", `Item: ${clean(input.item)}`, `Plans to ship: ${input.timing}`].join(" · ");
    // Same placeholders as a sourcing inquiry: the leads table needs a freight type, CBM and weight above zero.
    await db.prepare("INSERT INTO leads (id,lead_code,full_name,phone,email,service_type,cbm,weight_kg,density_kg_cbm,estimated_rate,source,contacted_status,sales_status,notes,consent,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind(leadId, leadCode, input.fullName, input.phone, email, "Sea Freight", 0.001, 0.001, null, 0, GUIDE_SOURCE, "No", "New", notes, 1, now.toISOString(), now.toISOString()).run();
    await saveInquirySource(db, "lead", leadId, request);
    ctx.waitUntil(sendGuideAlert((cf as unknown as { LEAD_EMAIL?: Parameters<typeof sendGuideAlert>[0] }).LEAD_EMAIL, { leadCode, fullName: input.fullName, phone: input.phone, email, item: input.item, timing: input.timing }));
    ctx.waitUntil(sendInquiryEmail(db, leadId, resendSender(cf as unknown as EmailEnv)));
    return json({ ok: true });
  } catch (error) {
    console.error("Landed cost guide sign-up failed", error);
    return json({ error: "We could not save your details. Please try again or message us on Messenger." }, 500);
  }
}
