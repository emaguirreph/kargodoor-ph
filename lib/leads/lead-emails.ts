// Automatic lead emails (Em, 2026-12-22): one right after a website inquiry, and one
// follow-up 3 days later if the lead is still open. Sent through Resend.
// No Cloudflare or Next.js imports, so it can be tested with node:sqlite.
import type { D1Database } from "@cloudflare/workers-types";
import type { SendEmail } from "@/lib/admin/email-verification";
import { messageFooter } from "@/lib/admin/customer-messages";
import { phoneKey } from "@/lib/admin/lead-followups";

const HOUR = 3600_000;
const DAY = 24 * HOUR;
export const LEAD_EMAIL_FROM = "KargoDoor PH <hello@kargodoorph.com>";
/** Replies go to the inbox Em reads; nothing receives mail at hello@. */
export const LEAD_EMAIL_REPLY_TO = "kargodoorph@gmail.com";
export const FOLLOWUP_AFTER_DAYS = 3;
/** If the cron was down, a follow-up older than this is skipped instead of sent late. */
const FOLLOWUP_LATEST_DAYS = 6;
/** One address gets at most this many inquiry emails a day, so the form can't be used to spam someone. */
export const MAX_INQUIRY_PER_ADDRESS = 2;
/** Resend's free plan allows 100 emails a day; the rest stays free for sign-in and sign-up codes. */
export const MAX_LEAD_EMAILS_PER_DAY = 60;
const MAX_PER_RUN = 10;
/** Follow-ups only go out between these Manila hours (8:00 AM to 7:59 PM). */
const FIRST_HOUR = 8, LAST_HOUR = 19;

const CALCULATOR = "https://kargodoorph.com/rates-calculator";
const SIGNUP = "https://kargodoorph.com/customer/signup";

/** One published article per email, picked by the kind of inquiry (Em, 2026-12-22). */
export const LEAD_ARTICLES = {
  sea: { slug: "packaging-requirements-shipping-quotation", title: "Packaging Requirements at Paano Humingi ng Shipping Quotation" },
  air: { slug: "sea-freight-vs-air-freight-philippines", title: "Sea Freight vs. Air Freight: Alin ang Mas Bagay sa Cargo Mo?" },
  sourcing: { slug: "1688-vs-alibaba-vs-taobao", title: "1688 vs Alibaba vs Taobao: Alin ang Para sa Business Mo?" },
  day3: { slug: "hidden-charges-sa-forwarder", title: "Hidden Charges sa Forwarder: 5 Tanong Bago Ka Mag-book" },
  day3Sourcing: { slug: "paano-mag-order-sa-1688-ipadala-sa-pilipinas", title: "Paano Mag-order sa 1688 at Ipadala sa Pilipinas" },
} as const;

export type LeadForEmail = {
  id: string;
  full_name: string;
  email: string | null;
  service_type: string;
  cbm: number;
  weight_kg: number;
  /** Centavos. */
  estimated_rate: number;
  source: string;
  notes: string | null;
};

const esc = (value: string) => value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
// Name and item are typed by the visitor and mailed to an address they typed, so links are taken out.
const noLinks = (value: string) => value.replace(/https?:\/\/\S+|www\.\S+|\S+\.[a-z]{2,}(\/\S*)?/gi, "").replace(/\s+/g, " ").trim();
const firstName = (name: string) => (noLinks(name).split(" ")[0] ?? "").replace(/[^\p{L}\p{M}'’-]/gu, "").slice(0, 30) || "there";
const noteValue = (notes: string | null, label: string) =>
  noLinks(new RegExp(`(?:^|·)\\s*${label}:\\s*([^·\\n]+)`, "i").exec(notes ?? "")?.[1] ?? "").slice(0, 80);

type Block = { p: string } | { title: string; list: string[] } | { button: string; href: string } | { article: string; href: string };
const article = (key: keyof typeof LEAD_ARTICLES): Block => ({ article: LEAD_ARTICLES[key].title, href: `https://kargodoorph.com/insights/${LEAD_ARTICLES[key].slug}` });

function render(subject: string, blocks: Block[]) {
  const text = [
    ...blocks.map((b) => "p" in b ? b.p : "list" in b ? [b.title, ...b.list.map((line) => `• ${line}`)].join("\n") : "article" in b ? `📖 Helpful guide: ${b.article}\n${b.href}` : `${b.button}: ${b.href}`),
    messageFooter,
  ].join("\n\n");
  const html = `<div style="font-family:Arial,sans-serif;font-size:16px;color:#0b1f45;line-height:1.5;max-width:520px">
${blocks.map((b) => "p" in b
    ? `<p>${esc(b.p)}</p>`
    : "list" in b
      ? `<div style="background:#f3f7fd;border-radius:14px;padding:14px 18px;margin:16px 0"><strong style="color:#003b9d">${esc(b.title)}</strong><ul style="margin:8px 0 0;padding-left:20px">${b.list.map((line) => `<li>${esc(line)}</li>`).join("")}</ul></div>`
      : "article" in b
        ? `<p>📖 Helpful guide:<br><a href="${esc(b.href)}" style="color:#003b9d;font-weight:700">${esc(b.article)}</a></p>`
        : `<p style="margin:22px 0"><a href="${esc(b.href)}" style="background:#003b9d;color:#fff;text-decoration:none;font-weight:700;padding:13px 26px;border-radius:999px;display:inline-block">${esc(b.button)}</a></p>`).join("\n")}
<p>${messageFooter}</p>
</div>`;
  return { subject, text, html };
}

const isSourcing = (lead: LeadForEmail) => lead.source === "Sourcing Inquiry";

/** Sent right after the inquiry. Same content as the admin "Initial Reply". */
export function inquiryEmail(lead: LeadForEmail) {
  const item = noteValue(lead.notes, "Item");
  const hi = { p: `Hi ${firstName(lead.full_name)}! 😊` };
  if (isSourcing(lead)) {
    const need = noteValue(lead.notes, "Type"), qty = noteValue(lead.notes, "Qty");
    return render("We got your sourcing inquiry | KargoDoor PH", [
      hi,
      { p: "Thank you for your sourcing inquiry! Our team will check it and get back to you." },
      { title: "🔎 YOUR INQUIRY", list: [item && `Product: ${item}`, need && `Request: ${need}`, qty && `Quantity: ${qty}`].filter(Boolean) as string[] },
      { p: "To help us find the right supplier, just reply to this email with a product photo or link, your quantity, and your target price." },
      article("sourcing"),
    ]);
  }
  const sea = lead.service_type === "Sea Freight";
  // Air leads without a CBM are saved with one worked out from the weight, so don't show it as theirs.
  const cbmGiven = !/CBM not given/i.test(lead.notes ?? "");
  const fee = `₱${Math.ceil(lead.estimated_rate / 100).toLocaleString("en-PH")}`;
  return render(`Your ${sea ? "sea" : "air"} shipping estimate: ${fee} | KargoDoor PH`, [
    hi,
    { p: "Thank you for your inquiry through the KargoDoor PH Shipping Calculator!" },
    { title: "📦 YOUR SHIPPING ESTIMATE", list: [
      item && `Item: ${item}`,
      `Shipping: ${sea ? "Sea Freight (3–5 weeks)" : "Air Freight (5–7 days)"}`,
      cbmGiven && `Declared Gross Volume (CBM): ${lead.cbm}`,
      `Declared Weight (kg): ${lead.weight_kg}`,
      `Estimated Shipping Fee: ${fee}`,
    ].filter(Boolean) as string[] },
    { p: "This is an estimate. The final fee is set after we measure your cargo at the China warehouse." },
    { title: "📋 For your official quotation, reply to this email with:", list: [
      "Item photo", "Total quantity", "Gross dimensions or total CBM", "Gross weight, including packaging", "Supplier location in China",
    ] },
    { p: "Ready to ship? Create your free account:" },
    { button: "Create my account", href: SIGNUP },
    article(sea ? "sea" : "air"),
  ]);
}

/** The one follow-up, 3 days later. */
export function followupEmail(lead: LeadForEmail) {
  const item = noteValue(lead.notes, "Item");
  const hi = { p: `Hi ${firstName(lead.full_name)}! 😊` };
  const last = { p: "This is our only follow-up email, so no worries if now is not the right time. You can reply anytime." };
  if (isSourcing(lead)) return render(`Still looking for ${item ? `your ${item}` : "a supplier"}? | KargoDoor PH`, [
    hi,
    { p: `Just following up on your sourcing inquiry${item ? ` for ${item}` : ""}. Do you still need help finding a supplier in China?` },
    { p: "Just reply to this email with a product photo or link, your quantity, and your target price." },
    article("day3Sourcing"),
    last,
  ]);
  const fee = `₱${Math.ceil(lead.estimated_rate / 100).toLocaleString("en-PH")}`;
  return render(`Still shipping ${item ? `your ${item}` : "from China"}? | KargoDoor PH`, [
    hi,
    { p: `Just following up on your ${item ? `${item} ` : ""}shipping estimate (${fee}).` },
    { p: "Would you like us to prepare your official quotation? Just reply to this email with your item photo, quantity, and box size and weight." },
    { p: "Size or weight changed? Check a new estimate here:" },
    { button: "Open the calculator", href: CALCULATOR },
    article("day3"),
    last,
  ]);
}

const missingTable = (error: unknown) => /no such table|no such column/i.test(String((error as Error)?.message ?? error));

async function deliver(db: D1Database, lead: LeadForEmail, kind: "inquiry" | "day3", send: SendEmail, now: number): Promise<"sent" | "failed" | "skipped"> {
  const email = String(lead.email ?? "").trim().toLowerCase();
  // Claim first so a double click or two overlapping cron runs never send twice.
  const claim = await db.prepare("INSERT INTO lead_emails (lead_id,kind,email,status,created_at) VALUES (?,?,?,'sending',?) ON CONFLICT(lead_id,kind) DO NOTHING")
    .bind(lead.id, kind, email, new Date(now).toISOString()).run();
  if (!(claim.meta?.changes ?? 0)) return "skipped";
  let status: "sent" | "failed" = "sent", detail: string | null = null;
  try {
    await send({ to: email, from: LEAD_EMAIL_FROM, replyTo: LEAD_EMAIL_REPLY_TO, ...(kind === "inquiry" ? inquiryEmail(lead) : followupEmail(lead)) });
  } catch (error) {
    status = "failed";
    detail = (error instanceof Error ? error.message : String(error)).slice(0, 300);
    console.error("Lead email failed", kind, detail);
  }
  await db.prepare("UPDATE lead_emails SET status=?, error=? WHERE lead_id=? AND kind=?").bind(status, detail, lead.id, kind).run();
  return status;
}

const sentSince = async (db: D1Database, since: number) =>
  Number((await db.prepare("SELECT COUNT(*) AS n FROM lead_emails WHERE created_at>=?").bind(new Date(since).toISOString()).first<{ n: number }>())?.n ?? 0);

/** Sends the instant email for a lead that was just saved. Never throws: the lead is saved either way. */
export async function sendInquiryEmail(db: D1Database, leadId: string, send: SendEmail, now = Date.now()): Promise<"sent" | "failed" | "skipped"> {
  try {
    const lead = await db.prepare("SELECT * FROM leads WHERE id=?").bind(leadId).first<LeadForEmail>();
    if (!lead?.email) return "skipped";
    if (await sentSince(db, now - DAY) >= MAX_LEAD_EMAILS_PER_DAY) return "skipped";
    const same = await db.prepare("SELECT COUNT(*) AS n FROM lead_emails WHERE email=? AND kind='inquiry' AND created_at>=?")
      .bind(lead.email.trim().toLowerCase(), new Date(now - DAY).toISOString()).first<{ n: number }>();
    if (Number(same?.n ?? 0) >= MAX_INQUIRY_PER_ADDRESS) return "skipped";
    return await deliver(db, lead, "inquiry", send, now);
  } catch (error) {
    if (!missingTable(error)) console.error("Lead email failed", error);
    return "skipped";
  }
}

/**
 * Day 3 follow-up, run by the cron. Only leads whose first email went out, that are
 * still New or Contacted. Stops when the lead is quoted, converted, closed, inactive,
 * archived, marked "Replied", already got follow-up 2 by hand, or is now a customer.
 * An address gets one follow-up in 30 days, about its newest inquiry.
 */
export async function runLeadFollowupEmails(db: D1Database, send: SendEmail, now = Date.now()): Promise<{ sent: number; failed: number; skipped?: string }> {
  const hour = new Date(now + 8 * HOUR).getUTCHours();
  if (hour < FIRST_HOUR || hour > LAST_HOUR) return { sent: 0, failed: 0, skipped: "night" };
  const iso = (ms: number) => new Date(ms).toISOString();
  let sent = 0, failed = 0;
  try {
    const room = MAX_LEAD_EMAILS_PER_DAY - await sentSince(db, now - DAY);
    if (room <= 0) return { sent, failed, skipped: "daily limit" };
    const leads = (await db.prepare(`SELECT l.* FROM lead_emails e JOIN leads l ON l.id=e.lead_id
      WHERE e.kind='inquiry' AND e.status='sent' AND e.created_at BETWEEN ? AND ?
        AND l.archived_at IS NULL AND l.lead_status='Active' AND l.sales_status IN ('New','Contacted')
        AND l.followup_stopped_at IS NULL AND l.followup_step < 2
        AND NOT EXISTS (SELECT 1 FROM lead_emails d WHERE d.kind='day3' AND (d.lead_id=l.id OR (d.email=e.email AND d.created_at>=?)))
        AND NOT EXISTS (SELECT 1 FROM leads n WHERE lower(n.email)=e.email AND n.created_at>l.created_at)
        AND NOT EXISTS (SELECT 1 FROM customers c WHERE lower(trim(c.email))=e.email)
      ORDER BY e.created_at ASC LIMIT ?`)
      .bind(iso(now - FOLLOWUP_LATEST_DAYS * DAY), iso(now - FOLLOWUP_AFTER_DAYS * DAY), iso(now - 30 * DAY), Math.min(room, MAX_PER_RUN))
      .all<LeadForEmail & { phone: string }>()).results;
    if (!leads.length) return { sent, failed };
    const customerPhones = new Set((await db.prepare("SELECT mobile FROM customers").all<{ mobile: string }>()).results.map((row) => phoneKey(row.mobile)).filter(Boolean));
    for (const lead of leads) {
      if (customerPhones.has(phoneKey(lead.phone))) continue;
      const result = await deliver(db, lead, "day3", send, now);
      if (result === "sent") sent++;
      else if (result === "failed") failed++;
    }
  } catch (error) {
    if (missingTable(error)) return { sent, failed, skipped: "no tables" };
    throw error;
  }
  return { sent, failed };
}

/** One line per automatic email, for the lead's admin page. */
export async function leadEmailStatus(db: D1Database, leadId: string): Promise<string[]> {
  try {
    const rows = (await db.prepare("SELECT kind,status,created_at FROM lead_emails WHERE lead_id=? ORDER BY created_at").bind(leadId).all<{ kind: string; status: string; created_at: string }>()).results;
    return rows.map((row) => `${row.kind === "inquiry" ? "Inquiry email" : "Day 3 follow-up email"}: ${row.status === "sent" ? "sent" : "not sent (failed)"} ${new Date(Date.parse(row.created_at) + 8 * HOUR).toISOString().slice(0, 10)}`);
  } catch (error) {
    if (missingTable(error)) return [];
    throw error;
  }
}
