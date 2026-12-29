import { getCloudflareContext } from "@opennextjs/cloudflare";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { getEstimate } from "@/lib/shipping-estimate";
import { specialHandling, specialHandlingText } from "@/lib/item-match";
import type { AdminEnv } from "@/lib/admin/security";
import { saveInquirySource } from "@/lib/admin/inquiry-source";
import { sendLeadAlert } from "@/lib/leads/notify";
import { sendInquiryEmail } from "@/lib/leads/lead-emails";
import { resendSender, type EmailEnv } from "@/lib/admin/email-verification";

export const runtime = "nodejs";

const leadInput = z.object({
  fullName: z.string().trim().min(1).max(160),
  // Email is required and the mobile optional (Em, 2026-12-04). The leads table needs a phone value.
  phone: z.string().trim().optional().default("").refine((value) => !value || /^[+\d() .-]{5,40}$/.test(value)),
  email: z.string().trim().max(254).email(),
  consent: z.literal(true),
  service: z.enum(["sea", "air"]),
  cbm: z.number().finite().nonnegative().max(1_000_000),
  weight: z.number().finite().positive().max(100_000_000),
  item: z.string().trim().max(300).optional().default(""),
  source: z.enum(["calculator", "chat"]).optional().default("calculator"),
}).strict().refine((lead) => lead.cbm > 0 || lead.service === "air");

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request) {
  try {
    if (!request.headers.get("content-type")?.toLowerCase().includes("application/json")) return json({ error: "Unsupported form format." }, 415);
    const raw = await request.json();
    const parsed = leadInput.safeParse(raw);
    if (!parsed.success) return json({ error: "Please enter a valid name, email, consent, and shipment details." }, 400);
    const input = parsed.data;
    // The calculators stop these before this point; a page opened before the change may not.
    const special = specialHandling(input.item);
    if (special) return json({ error: specialHandlingText(special) }, 400);
    const estimate = getEstimate(input);
    const { env: cf, ctx } = await getCloudflareContext();
    const db = (cf as unknown as AdminEnv).ADMIN_DB;
    const codes = (await db.prepare("SELECT lead_code FROM leads WHERE lead_code LIKE 'KD-LEAD-%'").all<{ lead_code: string }>()).results;
    const next = codes.reduce((max, row) => Math.max(max, Number(String(row.lead_code).replace("KD-LEAD-", "")) || 0), 0) + 1;
    const now = new Date().toISOString();
    // Air without a CBM: store the volume-weight equivalent so the lead still saves (CBM must be > 0).
    const cbm = input.cbm > 0 ? input.cbm : Math.max(0.001, Math.round((input.weight / 167) * 1000) / 1000);
    const notes = [input.item && `Item: ${input.item}`, input.cbm > 0 ? "" : "CBM not given (estimated from weight)"].filter(Boolean).join(" · ") || null;
    const leadCode = `KD-LEAD-${String(next).padStart(6, "0")}`;
    const leadId = randomUUID();
    await db.prepare("INSERT INTO leads (id,lead_code,full_name,phone,email,service_type,cbm,weight_kg,density_kg_cbm,estimated_rate,source,contacted_status,sales_status,notes,consent,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind(leadId, leadCode, input.fullName, input.phone || "Not given", input.email.toLowerCase(), input.service === "sea" ? "Sea Freight" : "Air Freight", cbm, input.weight, input.service === "sea" ? input.weight / cbm : null, Math.round(estimate.amount * 100), input.source === "chat" ? "Chat Assistant" : "Website Calculator", "No", "New", notes, 1, now, now).run();
    await saveInquirySource(db, "lead", leadId, request);
    ctx.waitUntil(sendLeadAlert((cf as unknown as { LEAD_EMAIL?: Parameters<typeof sendLeadAlert>[0] }).LEAD_EMAIL, {
      leadCode,
      fullName: input.fullName,
      phone: input.phone || "Not given",
      email: input.email,
      service: input.service === "sea" ? "Sea Freight" : "Air Freight",
      cbm,
      weightKg: input.weight,
      estimate: `₱${estimate.amount.toLocaleString("en-PH")}`,
      tier: estimate.packageName,
      item: input.item,
    }));
    ctx.waitUntil(sendInquiryEmail(db, leadId, resendSender(cf as unknown as EmailEnv)));
    return json({ estimate });
  } catch (error) {
    console.error("Website lead submission failed", error);
    return json({ error: "We could not save your inquiry. Please try again." }, 500);
  }
}
