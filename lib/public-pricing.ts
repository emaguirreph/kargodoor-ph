// Customer-facing shipping estimate (website calculator, home quick calculator,
// chat assistant, customer portal). It uses the admin quotation math in
// lib/admin/quotation-pricing.ts so the client sees the same price the admin
// would quote. Clients pick an item name only; the rate category stays hidden.
import { airQuote, itemCategories, seaQuote, type AirItem } from "./admin/quotation-pricing";

/** Last option in every item dropdown. Picking it hides the price: the client messages us first. */
export const otherItem = "My item is not on the list";

/**
 * Items the China warehouse must approve first (Em, 2026-12-04). No price is shown for them:
 * the client sees "Message us for a quote". Phones, tablets and computers are priced per unit
 * and carry batteries, so they are quoted by our team too.
 */
export const approvalItems: readonly string[] = [
  "Batteries",
  "Chemicals",
  "Medicines / health supplements",
  "Machines",
  "Motorized / electric tools & equipment",
  "Mobile phones",
  "Tablets",
  "Computers",
  "Mobile / computer parts & accessories",
];

/** Item names for the dropdowns, A to Z, without categories. */
export const publicItems: readonly string[] = Object.keys(itemCategories).sort((a, b) => a.localeCompare(b));

export type ItemStatus = "ok" | "approval" | "unlisted" | "missing";

/** Matches the dropdown value (or an old free-text item) against our item list, ignoring case. */
export function findItem(item: unknown): string | null {
  const wanted = String(item ?? "").trim().toLowerCase();
  if (!wanted) return null;
  return publicItems.find((name) => name.toLowerCase() === wanted) ?? null;
}

export function itemStatus(item: unknown): ItemStatus {
  const raw = String(item ?? "").trim();
  if (!raw) return "missing";
  const found = findItem(raw);
  if (!found) return "unlisted";
  return approvalItems.includes(found) ? "approval" : "ok";
}

/** Air rate group for an item (admin Air items). Approval items never reach this. */
const airPremiumItems = new Set([
  "Cables / chargers", "Cosmetics", "Electrical appliances", "Food ingredients", "Packaged non-alcoholic food",
  "Home appliances except TV", "Keyboard / mouse / earphones", "LED lights", "Lighting / fixtures", "Speakers",
  "Solar panels", "E-bikes / accessories", "TV", "USB", "Watches",
]);
export const airItemFor = (item: string): AirItem =>
  airPremiumItems.has(item) ? "Liquid, Powder, Food, Computer Parts, Electronics" : "Ordinary Items";

export type PublicEstimate = { packageName: string; amount: number };

/**
 * Estimated all-in shipping fee in pesos (the ₱30 transfer fee is inside, as in the admin),
 * or null when the item needs our team (approval items, unlisted items) or the sizes are invalid.
 * Air without a CBM is billed on its weight.
 */
export function publicEstimate(service: "sea" | "air", item: unknown, cbm: number, weight: number): PublicEstimate | null {
  const found = findItem(item);
  if (!found || approvalItems.includes(found)) return null;
  if (!(Number.isFinite(weight) && weight > 0) || !(Number.isFinite(cbm) && cbm >= 0)) return null;
  if (service === "sea") {
    if (!(cbm > 0)) return null;
    const quote = seaQuote(itemCategories[found], cbm, weight);
    return { packageName: quote.packageTier, amount: Math.round(quote.final * 100) / 100 };
  }
  const airCbm = cbm > 0 ? cbm : weight / 167;
  const quote = airQuote(airItemFor(found), airCbm, weight, 1);
  return { packageName: "Air Freight", amount: quote.final };
}

/** CBM from box size in centimetres × number of boxes. */
export const cbmFromBox = (lengthCm: number, widthCm: number, heightCm: number, boxes = 1) =>
  [lengthCm, widthCm, heightCm, boxes].every((n) => Number.isFinite(n) && n > 0)
    ? Math.round(((lengthCm * widthCm * heightCm) / 1_000_000) * boxes * 10_000) / 10_000
    : 0;

/** Our WhatsApp / text number (main contact number on the site, WhatsApp confirmed by Em 2026-12-04). */
export const contactMobile = "09199323077";
export const contactMobileDisplay = "0919 932 3077";

/** Ready-to-send message asking us to quote an item that needs approval or is not on our list. */
export function quoteRequestMessage(input: { item: string; service: "sea" | "air"; cbm?: number; weight?: number; note?: string }) {
  const item = input.item && input.item !== otherItem ? input.item : "[my item]";
  const size = [input.cbm ? `${input.cbm} CBM` : "", input.weight ? `${input.weight} kg` : ""].filter(Boolean).join(", ");
  return `Hi KargoDoor! I want to ship ${item} from China by ${input.service === "sea" ? "sea" : "air"}${size ? ` (${size})` : ""}. ${input.note ?? "Can you check with your China warehouse and send me a quote?"} Thank you!`;
}

export const whatsappLink = (text: string, number = contactMobile) =>
  `https://wa.me/63${number.replace(/^0/, "")}?text=${encodeURIComponent(text)}`;
export const smsLink = (text: string, number = contactMobile) => `sms:${number}?body=${encodeURIComponent(text)}`;

/** Prohibited items (warehouse sign, Em 2026-12-04). The China warehouse refuses them and reports them. */
export const prohibitedItems = [
  "Counterfeit / fake goods",
  "Ukay-ukay",
  "Highly flammable goods",
  "Firearms and ammunition",
  "Vapes / cigarettes",
  "Dangerous drugs",
] as const;
