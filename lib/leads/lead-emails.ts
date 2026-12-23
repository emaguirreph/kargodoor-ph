// Automatic lead emails (Em, 2026-12-22): one right after a website inquiry, and one
// follow-up 3 days later if the lead is still open. Sent through Resend.
// No Cloudflare or Next.js imports, so it can be tested with node:sqlite.
import type { D1Database } from "@cloudflare/workers-types";
import type { SendEmail } from "@/lib/admin/email-verification";
import { messageFooter } from "@/lib/admin/customer-messages";
import { MESSENGER_URL } from "@/lib/contact-links";
import { GUIDE_PATH, GUIDE_SOURCE } from "@/lib/landed-cost-guide";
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

type Block = { p: string } | { title: string; list: string[] } | { title: string; steps: string[] } | { button: string; href: string } | { article: string; href: string } | { contacts: { label: string; detail: string; href: string; color: string }[] };
const article = (key: keyof typeof LEAD_ARTICLES): Block => ({ article: LEAD_ARTICLES[key].title, href: `https://kargodoorph.com/insights/${LEAD_ARTICLES[key].slug}` });

function render(subject: string, blocks: Block[]) {
  const text = [
    ...blocks.map((b) => "p" in b ? b.p : "list" in b ? [b.title, ...b.list.map((line) => `• ${line}`)].join("\n") : "steps" in b ? [b.title, ...b.steps.map((line, n) => `${n + 1}. ${line}`)].join("\n") : "contacts" in b ? b.contacts.map((c) => `${c.label}: ${c.detail} (${c.href})`).join("\n") : "article" in b ? `📖 Helpful guide: ${b.article}\n${b.href}` : `${b.button}: ${b.href}`),
    messageFooter,
  ].join("\n\n");
  const html = `<div style="font-family:Arial,sans-serif;font-size:16px;color:#0b1f45;line-height:1.5;max-width:520px">
${blocks.map((b) => "p" in b
    ? `<p>${esc(b.p)}</p>`
    : "list" in b || "steps" in b
      ? `<div style="background:#f3f7fd;border-radius:14px;padding:14px 18px;margin:16px 0"><strong style="color:#003b9d">${esc(b.title)}</strong>${"list" in b ? "<ul" : "<ol"} style="margin:8px 0 0;padding-left:22px">${("list" in b ? b.list : b.steps).map((line) => `<li>${esc(line)}</li>`).join("")}${"list" in b ? "</ul>" : "</ol>"}</div>`
      : "contacts" in b
        ? `<p style="margin:16px 0">${b.contacts.map((c) => `<a href="${esc(c.href)}" style="background:${c.color};color:#fff;text-decoration:none;font-weight:700;font-size:15px;padding:12px 20px;border-radius:999px;display:inline-block;margin:0 8px 10px 0">${esc(c.label)}: ${esc(c.detail)}</a>`).join("")}</p>`
      : "article" in b
        ? `<p>📖 Helpful guide:<br><a href="${esc(b.href)}" style="color:#003b9d;font-weight:700">${esc(b.article)}</a></p>`
        : `<p style="margin:22px 0"><a href="${esc(b.href)}" style="background:#003b9d;color:#fff;text-decoration:none;font-weight:700;padding:13px 26px;border-radius:999px;display:inline-block">${esc(b.button)}</a></p>`).join("\n")}
<p>${messageFooter}</p>
</div>`;
  return { subject, text, html };
}

const isSourcing = (lead: LeadForEmail) => lead.source === "Sourcing Inquiry";
const isGuide = (lead: LeadForEmail) => lead.source === GUIDE_SOURCE;

/** Never accepted (warehouse sign, Em 2026-12-04, plus the admin Shipping Instructions list, 2026-12-19). */
export const PROHIBITED = ["Counterfeit or fake goods", "Ukay-ukay", "Highly flammable goods and explosives", "Firearms and ammunition", "High-powered laser machines", "Vapes and cigarettes", "Dangerous drugs"];
/** Accepted only after our team checks with the warehouse. */
export const ASK_FIRST = ["Batteries, or items with batteries", "Liquids and chemicals", "Food, medicines and cosmetics", "Phones, tablets and computers", "Machines and motorized tools"];
const ASK_FIRST_ITEM = /batter|power ?bank|liquid|chemical|perfume|pabango|\boil|paint|glue|food|snack|medicine|gamot|vitamin|supplement|cosmetic|make ?up|lotion|skin ?care|phone(?! *(case|holder|stand|strap))|tablet|laptop|computer|machine|motor|drill|e-?bike|scooter/i;

/** Our WhatsApp and Messenger, in every email (Em, 2026-12-22). */
const CONTACT: Block = { contacts: [
  { label: "WhatsApp", detail: "0919 932 3077", href: "https://wa.me/639199323077", color: "#1a7f46" },
  { label: "Messenger", detail: "KargoDoorPH", href: MESSENGER_URL, color: "#003b9d" },
] };
const signupButton: Block = { button: "Create my free account", href: SIGNUP };
const cargoRules: Block[] = [
  { title: "⚠️ CONTACT US FIRST, before you buy or ship:", list: ASK_FIRST },
  { title: "🚫 PROHIBITED, we cannot accept:", list: PROHIBITED },
  { p: "Not sure about your item? Send us a photo first. Reply to this email or message us:" },
  CONTACT,
];
/** Put at the top when what they typed looks like cargo that needs approval. */
const askFirstNote = (item: string): Block[] => ASK_FIRST_ITEM.test(item)
  ? [{ p: `⚠️ Your item (${item}) may need our approval first. Please message us before you buy or ship it.` }]
  : [];

/** Sent right after the inquiry. Goal (Em, 2026-12-22): sign up, follow the steps, ask first about sensitive cargo. */
export function inquiryEmail(lead: LeadForEmail) {
  const item = noteValue(lead.notes, "Item");
  const hi = { p: `Hi ${firstName(lead.full_name)}! 😊` };
  if (isSourcing(lead)) {
    const need = noteValue(lead.notes, "Type"), qty = noteValue(lead.notes, "Qty");
    return render("We got your sourcing inquiry | KargoDoor PH", [
      hi,
      { p: "Thank you for your sourcing inquiry! Our team will check it and get back to you." },
      { title: "🔎 YOUR INQUIRY", list: [item && `Product: ${item}`, need && `Request: ${need}`, qty && `Quantity: ${qty}`].filter(Boolean) as string[] },
      ...askFirstNote(item),
      { p: "To help us find the right supplier, reply to this email with a product photo or link, your quantity, and your target price." },
      { p: "While you wait, create your free KargoDoor account so you're ready to ship:" },
      signupButton,
      ...cargoRules,
      article("sourcing"),
    ]);
  }
  if (isGuide(lead)) return render("Your free Landed Cost Guide | KargoDoor PH", [
    hi,
    { p: "Here is your Landed Cost Guide, with our sea and air rates and a worksheet for your own order." },
    { button: "Open the guide", href: `https://kargodoorph.com${GUIDE_PATH}` },
    ...askFirstNote(item),
    { p: `Want the shipping cost${item ? ` for your ${item}` : ""}? Reply with a photo of the item, the box size and the weight. We will compute it for you.` },
    CONTACT,
    { p: "Ready to ship? Create your free account to get your own KDOOR cargo code:" },
    signupButton,
  ]);
  const sea = lead.service_type === "Sea Freight";
  // Air leads without a CBM are saved with one worked out from the weight, so don't show it as theirs.
  const cbmGiven = !/CBM not given/i.test(lead.notes ?? "");
  const fee = `₱${Math.ceil(lead.estimated_rate / 100).toLocaleString("en-PH")}`;
  return render(`Your ${sea ? "sea" : "air"} shipping estimate: ${fee} | KargoDoor PH`, [
    hi,
    { p: "Thank you for your inquiry! Here is your estimate, and how to start shipping with us." },
    { title: "📦 YOUR SHIPPING ESTIMATE", list: [
      item && `Item: ${item}`,
      `Shipping: ${sea ? "Sea Freight (3–5 weeks)" : "Air Freight (5–7 days)"}`,
      cbmGiven && `Declared Gross Volume (CBM): ${lead.cbm}`,
      `Declared Weight (kg): ${lead.weight_kg}`,
      `Estimated Shipping Fee: ${fee}`,
    ].filter(Boolean) as string[] },
    { p: "The final fee is set after we measure your cargo at the China warehouse." },
    ...askFirstNote(item),
    { p: "Your next step: create your free account to get your own KDOOR cargo code." },
    signupButton,
    { title: "✅ HOW TO SHIP", steps: [
      "Create your account and confirm your email. You'll get your KDOOR cargo code.",
      "Send your supplier your cargo code and our China warehouse address. Both are in your account.",
      "Make sure your supplier writes your cargo code on EVERY box. We can't identify boxes without it.",
      "Once your supplier ships, send us the courier tracking number.",
      "Pay when your cargo arrives at our Malabon warehouse. No upfront fees.",
    ] },
    ...cargoRules,
    article(sea ? "sea" : "air"),
  ]);
}

/** The one follow-up, 3 days later. */
export function followupEmail(lead: LeadForEmail) {
  const item = noteValue(lead.notes, "Item");
  const hi = { p: `Hi ${firstName(lead.full_name)}! 😊` };
  const contact: Block[] = [
    { p: "⚠️ Shipping batteries, liquids, chemicals, food, medicines, cosmetics, gadgets or machines? Contact us first, before you buy or ship. Fake goods, ukay-ukay, flammables, explosives, firearms, high-powered lasers, vapes, cigarettes and drugs are not accepted." },
    { p: "Questions? Reply to this email or message us:" },
    CONTACT,
  ];
  const last = { p: "This is our only follow-up email, so no worries if now is not the right time. You can sign up anytime." };
  if (isSourcing(lead)) return render(`Still looking for ${item ? `your ${item}` : "a supplier"}? | KargoDoor PH`, [
    hi,
    { p: `Just following up on your sourcing inquiry${item ? ` for ${item}` : ""}. If you still need a supplier, reply with a product photo or link, your quantity, and your target price.` },
    { p: "Already have a supplier? Create your free account to get your KDOOR cargo code and start shipping:" },
    signupButton, ...contact, article("day3Sourcing"), last,
  ]);
  if (isGuide(lead)) return render(`Need the shipping cost${item ? ` for your ${item}` : ""}? | KargoDoor PH`, [
    hi,
    { p: "Did you get to fill in your Landed Cost worksheet? The shipping cost is usually the missing number." },
    { p: "Reply with a photo of the item, the box size and the weight, and we will compute it for you." },
    { button: "Open the guide again", href: `https://kargodoorph.com${GUIDE_PATH}` },
    ...contact, last,
  ]);
  const fee = `₱${Math.ceil(lead.estimated_rate / 100).toLocaleString("en-PH")}`;
  return render(`Ready to ship ${item ? `your ${item}` : "from China"}? Get your cargo code | KargoDoor PH`, [
    hi,
    { p: `Are you still planning to ship ${item ? `your ${item}` : "from China"}? Your estimate was ${fee}.` },
    { p: "You only need a free account to start. Sign up, confirm your email, and get your KDOOR cargo code and our China warehouse address for your supplier." },
    signupButton,
    { p: "Remember: your cargo code must be on EVERY box. No upfront fees. You pay when your cargo arrives at our Malabon warehouse." },
    ...contact, article("day3"), last,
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
      WHERE e.kind='inquiry' AND e.status='sent' AND e.error IS NULL AND e.created_at BETWEEN ? AND ?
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

/**
 * Emails sent by hand from the lead page share this table with the automatic ones, so a
 * lead gets each email once, whoever sent it (Em, 2026-12-22): Initial Reply takes the
 * inquiry email's row and Follow-Up takes the day 3 row. Check-In has no automatic twin,
 * so it gets its own lead_id; as a "day3" row it also holds back the day 3 email.
 */
const BY_HAND = "Sent by hand";
export type LeadMessageKey = "initial" | "follow-up" | "check-in";
export type LeadMessageSent = { at: string; automatic: boolean };
const messageRow = (leadId: string, key: LeadMessageKey): [string, "inquiry" | "day3"] =>
  key === "initial" ? [leadId, "inquiry"] : key === "follow-up" ? [leadId, "day3"] : [`${leadId}#check-in`, "day3"];

/** Which lead page messages already went out by email. A failed one can be sent again. */
export async function leadMessagesSent(db: D1Database, leadId: string): Promise<Map<string, LeadMessageSent>> {
  const sent = new Map<string, LeadMessageSent>();
  try {
    const rows = (await db.prepare("SELECT lead_id,kind,error,created_at FROM lead_emails WHERE lead_id IN (?,?) AND status<>'failed'")
      .bind(leadId, `${leadId}#check-in`).all<{ lead_id: string; kind: string; error: string | null; created_at: string }>()).results;
    for (const row of rows)
      sent.set(row.lead_id !== leadId ? "check-in" : row.kind === "inquiry" ? "initial" : "follow-up", { at: row.created_at, automatic: row.error !== BY_HAND });
  } catch (error) {
    if (!missingTable(error)) throw error;
  }
  return sent;
}

/** Sends one message by hand, at most once per lead. Returns false when it already went out. */
export async function sendLeadMessageOnce(db: D1Database, leadId: string, key: LeadMessageKey, email: string, send: () => Promise<void>, now: number): Promise<boolean> {
  const [rowId, kind] = messageRow(leadId, key);
  const claim = await db.prepare(`INSERT INTO lead_emails (lead_id,kind,email,status,error,created_at) VALUES (?,?,?,'sending',?,?)
    ON CONFLICT(lead_id,kind) DO UPDATE SET email=excluded.email, status='sending', error=excluded.error, created_at=excluded.created_at WHERE lead_emails.status='failed'`)
    .bind(rowId, kind, email.toLowerCase(), BY_HAND, new Date(now).toISOString()).run();
  if (!(claim.meta?.changes ?? 0)) return false;
  const finish = (status: "sent" | "failed") => db.prepare("UPDATE lead_emails SET status=? WHERE lead_id=? AND kind=?").bind(status, rowId, kind).run();
  try { await send(); } catch (error) { await finish("failed"); throw error; }
  await finish("sent");
  return true;
}

/** Date of the last automatic email each lead got ("Dec 22"), for the Leads list. */
export async function automaticEmailsSent(db: D1Database, since: string): Promise<Map<string, string>> {
  try {
    const rows = (await db.prepare("SELECT lead_id, MAX(created_at) AS at FROM lead_emails WHERE status='sent' AND error IS NULL AND created_at>=? GROUP BY lead_id").bind(since).all<{ lead_id: string; at: string }>()).results;
    return new Map(rows.map((row) => [row.lead_id, new Date(row.at).toLocaleDateString("en-US", { timeZone: "Asia/Manila", month: "short", day: "numeric" })]));
  } catch (error) {
    if (missingTable(error)) return new Map();
    throw error;
  }
}

/** One line per automatic email, for the lead's admin page. */
export async function leadEmailStatus(db: D1Database, leadId: string): Promise<string[]> {
  try {
    const rows = (await db.prepare("SELECT kind,status,created_at FROM lead_emails WHERE lead_id=? AND (error IS NULL OR error<>?) ORDER BY created_at").bind(leadId, BY_HAND).all<{ kind: string; status: string; created_at: string }>()).results;
    return rows.map((row) => `${row.kind === "inquiry" ? "Inquiry email" : "Day 3 follow-up email"}: ${row.status === "sent" ? "sent" : "not sent (failed)"} ${new Date(Date.parse(row.created_at) + 8 * HOUR).toISOString().slice(0, 10)}`);
  } catch (error) {
    if (missingTable(error)) return [];
    throw error;
  }
}
