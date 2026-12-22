// The email and text a customer gets for each shipment status (wording approved by Em, 2026-12-22).
// Emails reuse the admin status messages, so a wording change there reaches both.
import { messageFooter, shipmentStatusMessages, type ShipmentMessageInput } from "@/lib/admin/customer-messages";

export const statusStages = [
  "awaiting-supplier-dispatch", "china-warehouse", "china-port", "sea-transit", "air-transit",
  "manila-port", "gatepass", "malabon-warehouse", "delivered",
] as const;
export type StatusStage = (typeof statusStages)[number];
export const isStatusStage = (value: unknown): value is StatusStage => (statusStages as readonly string[]).includes(String(value));

/** Position in the journey; sea and air transit are the same step. */
export const stageRank = (stage: string) =>
  ({ "awaiting-supplier-dispatch": 0, "china-warehouse": 1, "china-port": 2, "sea-transit": 3, "air-transit": 3, "manila-port": 4, gatepass: 5, "malabon-warehouse": 6, delivered: 7 })[stage] ?? -1;

export const stageLabels: Record<StatusStage, string> = {
  "awaiting-supplier-dispatch": "Awaiting Supplier Package", "china-warehouse": "China Warehouse", "china-port": "China Port",
  "sea-transit": "Sea Transit", "air-transit": "Air Transit", "manila-port": "Manila Port", gatepass: "Gatepass",
  "malabon-warehouse": "Malabon Warehouse", delivered: "Delivered",
};

/** Em's pick: every stage is emailed, only these two are also texted. */
export const smsStages: readonly StatusStage[] = ["china-warehouse", "malabon-warehouse"];

/** `balance` is what the customer still owes, in centavos. */
export type StatusNoticeInput = ShipmentMessageInput & { balance: number; fullyPaid: boolean };

const text = (value: unknown) => String(value ?? "").trim();
const esc = (value: string) => value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const amount = (centavos: number) => (centavos / 100).toLocaleString("en-PH", { minimumFractionDigits: centavos % 100 ? 2 : 0, maximumFractionDigits: 2 });
const longDate = (value: unknown) => {
  const date = text(value);
  return /^\d{4}-\d{2}-\d{2}$/.test(date)
    ? new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })
    : date;
};
const isBig = (input: StatusNoticeInput) => Number(text(input.verifiedCbm) || text(input.declaredCbm)) >= 2;

function subject(stage: StatusStage, input: StatusNoticeInput): string {
  const tracking = text(input.tracking);
  const tail = tracking ? ` | ${tracking}` : "";
  switch (stage) {
    case "awaiting-supplier-dispatch": return `Your shipment ${tracking} is all set`.replace("  ", " ");
    case "china-warehouse": return `Your cargo arrived at our China warehouse${tail}`;
    case "china-port": return `Your shipment cleared China customs${tail}`;
    case "sea-transit": case "air-transit": return `Your shipment is on its way to Manila${tail}`;
    case "manila-port": return `Your shipment has arrived in Manila${tail}`;
    case "gatepass": return `Your shipment cleared customs${tail}`;
    case "malabon-warehouse":
      return `Ready for ${isBig(input) ? "delivery or pickup" : "pickup"}: ${tracking || "your shipment"} | ${input.fullyPaid ? "Fully paid" : `Balance: ₱${amount(input.balance)}`}`;
    case "delivered": return `Your shipment was delivered${tail}`;
  }
}

/** The admin message for the stage, as blocks of lines, adjusted for email. */
function blocks(stage: StatusStage, input: StatusNoticeInput): string[][] {
  const message = shipmentStatusMessages({ ...input, eta: longDate(input.eta) }).find(([key]) => key === stage)?.[2] ?? "";
  let parts = message.split("\n\n").map((block) => block.split("\n").filter((line) => line && !line.startsWith("Track: "))).filter((block) => block.length);
  parts = parts.filter((block) => block[0] !== messageFooter);
  if (stage === "malabon-warehouse") {
    const due = parts.findIndex((block) => block[0].startsWith("💰 Total Due"));
    if (due < 0) throw new Error("The Malabon message has no Total Due line.");
    if (input.fullyPaid) {
      // Everything between the bill and the pickup or delivery steps is about paying.
      const next = parts.findIndex((block, index) => index > due && /^(🛵|🚚)/u.test(block[0]));
      if (next < 0) throw new Error("The Malabon message has no pickup steps.");
      parts.splice(due, next - due, ["Your shipment is fully paid. Thank you! ✅"]);
    } else {
      parts[due] = [`💰 Balance: ₱${amount(input.balance)}`];
      // Bank and GCash belong in one box.
      const gcash = parts.findIndex((block) => block[0].startsWith("GCash:"));
      if (gcash > 0) parts[gcash - 1].push(...parts.splice(gcash, 1)[0]);
    }
  }
  if (stage === "delivered")
    parts = [parts[0], ["Any concern with your cargo? Just reply to this email and we'll help right away."],
      ["⭐ How did we do? Just reply here.", "🤝 Know someone who imports from China? We'd love your referral."]];
  return parts;
}

export const statusSubject = subject;

export function statusEmail(stage: StatusStage, input: StatusNoticeInput): { subject: string; text: string; html: string } {
  const parts = blocks(stage, input);
  const tracking = text(input.tracking);
  const link = `https://www.kargodoorph.com/track${tracking ? `?tracking=${encodeURIComponent(tracking)}` : ""}`;
  const withButton = !["malabon-warehouse", "delivered"].includes(stage);
  const box = 'style="background:#f3f7fd;border-radius:14px;padding:14px 18px;margin:16px 0"';
  const html = parts.map((lines) => {
    const titled = /^\p{Extended_Pictographic}\uFE0F? [A-Z ]+$/u.test(lines[0]) && lines.length > 1;
    if (lines[0].startsWith("💰 Balance")) return `<p style="font-size:20px;font-weight:700;color:#003b9d">${esc(lines[0])}</p>`;
    if (!titled) return `<p>${lines.map(esc).join("<br>")}</p>`;
    const rest = lines.slice(1);
    const bullets = rest.filter((line) => line.startsWith("• ")), plain = rest.filter((line) => !line.startsWith("• "));
    return `<div ${box}><strong style="color:#003b9d">${esc(lines[0])}</strong>${bullets.length ? `<ul style="margin:8px 0 0;padding-left:22px">${bullets.map((line) => `<li>${esc(line.slice(2))}</li>`).join("")}</ul>` : ""}${plain.length ? `<p style="margin:8px 0 0">${plain.map(esc).join("<br>")}</p>` : ""}</div>`;
  }).join("\n");
  return {
    subject: subject(stage, input),
    text: [...parts.map((lines) => lines.join("\n")), ...(withButton ? [`Track my shipment: ${link}`] : []), messageFooter].join("\n\n"),
    html: `<div style="font-family:Arial,sans-serif;font-size:16px;color:#0b1f45;line-height:1.5;max-width:520px">
${html}
${withButton ? `<p style="margin:22px 0"><a href="${esc(link)}" style="background:#003b9d;color:#fff;text-decoration:none;font-weight:700;padding:13px 26px;border-radius:999px;display:inline-block">Track my shipment</a></p>\n` : ""}<p>${messageFooter}</p>
</div>`,
  };
}

/** Plain letters only: one emoji, ₱ or ñ-type accent outside the SMS alphabet cuts the limit from 160 to 70. */
const plain = (value: string) => value.normalize("NFD").replace(/[^\x20-\x7e]/g, "").trim();

/** The text for a stage, or null when the stage is not texted. No links and no payment numbers, on purpose. */
export function statusSms(stage: StatusStage, input: StatusNoticeInput, emailed: boolean): string | null {
  if (!smsStages.includes(stage)) return null;
  const name = plain(text(input.customerName).split(/\s+/)[0] ?? "").slice(0, 15) || "there";
  const tracking = plain(text(input.tracking));
  const received = plain(longDate(input.received));
  const sign = " - KargoDoor PH";
  let body: string;
  if (stage === "china-warehouse")
    body = `Hi ${name}! Your cargo ${tracking} arrived at our China warehouse${received ? ` on ${received}` : ""}. We will update you when it ships.`;
  else {
    const money = input.fullyPaid ? "Fully paid, thank you!" : `Balance: P${amount(input.balance)}.`;
    const steps = emailed
      ? input.fullyPaid ? "Pickup steps are in your email." : "Payment and pickup steps are in your email."
      : `Message us at 0919 932 3077 for ${input.fullyPaid ? "pickup" : "payment and pickup"}.`;
    body = `Hi ${name}! ${tracking} is ready at our Malabon warehouse. ${money} ${steps}`;
  }
  body = body.replace(/ {2,}/g, " ");
  // The sender name already says who it is from, so the sign-off goes first when space is short.
  return body.length + sign.length <= 160 ? body + sign : body;
}
