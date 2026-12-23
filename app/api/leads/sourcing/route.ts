import { getCloudflareContext } from "@opennextjs/cloudflare";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { AdminEnv } from "@/lib/admin/security";
import { saveInquirySource } from "@/lib/admin/inquiry-source";
import { sendSourcingAlert } from "@/lib/leads/notify";
import { sendInquiryEmail } from "@/lib/leads/lead-emails";
import { resendSender, type EmailEnv } from "@/lib/admin/email-verification";
import { SOURCING_NEEDS } from "@/lib/sourcing";

export const runtime = "nodejs";

const text = (max: number) => z.string().trim().max(max).optional().default("");

const sourcingInput = z.object({
  fullName: z.string().trim().min(1).max(160),
  phone: z.string().trim().regex(/^[+\d() .-]{5,40}$/),
  email: z.string().trim().max(254).optional().default("").refine((value) => !value || z.string().email().safeParse(value).success),
  consent: z.literal(true),
  product: z.string().trim().min(1).max(200),
  need: z.enum(SOURCING_NEEDS),
  quantity: text(80),
  details: text(1000),
}).strict();

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
// Notes are split on "·" by the admin Leads page, so keep customer text from adding its own.
const clean = (value: string) => value.replace(/[·\r\n]+/g, " ").replace(/\s+/g, " ").trim();

export async function POST(request: Request) {
  try {
    if (!request.headers.get("content-type")?.toLowerCase().includes("application/json")) return json({ error: "Unsupported form format." }, 415);
    const parsed = sourcingInput.safeParse(await request.json());
    if (!parsed.success) return json({ error: "Please enter your name, a valid phone number, what you are looking for, and tick the consent box." }, 400);
    const input = parsed.data;
    const { env: cf, ctx } = await getCloudflareContext();
    const db = (cf as unknown as AdminEnv).ADMIN_DB;
    const codes = (await db.prepare("SELECT lead_code FROM leads WHERE lead_code LIKE 'KD-LEAD-%'").all<{ lead_code: string }>()).results;
    const next = codes.reduce((max, row) => Math.max(max, Number(String(row.lead_code).replace("KD-LEAD-", "")) || 0), 0) + 1;
    const leadCode = `KD-LEAD-${String(next).padStart(6, "0")}`;
    const now = new Date().toISOString();
    const notes = [
      "SOURCING INQUIRY (no shipping size yet)",
      `Item: ${clean(input.product)}`,
      `Type: ${input.need}`,
      input.quantity && `Qty: ${clean(input.quantity)}`,
      input.details && `Details: ${clean(input.details)}`,
    ].filter(Boolean).join(" · ");
    // The leads table needs a freight type, CBM and weight above zero. A sourcing inquiry has none yet,
    // so it saves placeholders (Sea, 0.001 CBM, 0.001 kg, ₱0) and the Source + notes say what it really is.
    const leadId = randomUUID();
    await db.prepare("INSERT INTO leads (id,lead_code,full_name,phone,email,service_type,cbm,weight_kg,density_kg_cbm,estimated_rate,source,contacted_status,sales_status,notes,consent,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind(leadId, leadCode, input.fullName, input.phone, input.email.toLowerCase() || null, "Sea Freight", 0.001, 0.001, null, 0, "Sourcing Inquiry", "No", "New", notes, 1, now, now).run();
    await saveInquirySource(db, "lead", leadId, request);
    ctx.waitUntil(sendSourcingAlert((cf as unknown as { LEAD_EMAIL?: Parameters<typeof sendSourcingAlert>[0] }).LEAD_EMAIL, {
      leadCode,
      fullName: input.fullName,
      phone: input.phone,
      email: input.email,
      product: input.product,
      need: input.need,
      quantity: input.quantity,
      details: input.details,
    }));
    ctx.waitUntil(sendInquiryEmail(db, leadId, resendSender(cf as unknown as EmailEnv)));
    return json({ ok: true });
  } catch (error) {
    console.error("Sourcing inquiry failed", error);
    return json({ error: "We could not send your inquiry. Please try again or message us on Messenger." }, 500);
  }
}
