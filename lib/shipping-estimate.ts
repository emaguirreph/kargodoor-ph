// Website estimate = the admin quotation price, from the same engine
// (lib/admin/quotation-pricing.ts), ₱30 transfer fee inside, whole pesos rounded up.
// Em, 2026-12-13: "make sure we follow admin". The item typed picks the air rate and
// spots phones, tablets and computers (2026-12-29); other sea cargo is priced as Low Value.
import { airQuote, airVolumetricFactor, seaQuote } from "./admin/quotation-pricing";
import { airItemFor, pieceDevice } from "./item-match";

export function getSeaEstimate(cbm: number, weight: number) {
  const quote = seaQuote("LOW VALUE GOODS", cbm, weight);
  return { packageName: quote.packageTier, amount: quote.final };
}

/** Ordinary goods. weight = billable weight (the higher of actual weight or CBM × 167). */
export function getAirEstimate(weight: number) {
  // CBM 0 is fine here: the caller already picked the higher weight.
  const quote = airQuote("Ordinary Items", Number.MIN_VALUE, weight, 1);
  return { packageName: "Air Freight", amount: quote.final };
}

export type Cargo = { service: "sea" | "air"; item: string; cbm: number; weight: number; pieces?: number };
export type Estimate = { packageName: string; amount: number; /** The rate used, in words. */ basis?: string };

const peso = (amount: number) => `₱${amount.toLocaleString("en-PH")}`;

/** The estimate every website form uses. Throws when a phone, tablet or computer has no piece count. */
export function getEstimate({ service, item, cbm, weight, pieces = 0 }: Cargo): Estimate {
  const device = pieceDevice(service, item);
  if (device && (!Number.isInteger(pieces) || pieces < 1)) throw new Error(`How many ${device}s?`);
  const count = `${pieces} ${device}${pieces === 1 ? "" : "s"}`;
  if (service === "sea") {
    if (!device) return getSeaEstimate(cbm, weight);
    const quote = seaQuote("MOBILE / COMPUTERS / TABLETS", cbm, weight, pieces);
    return { packageName: quote.packageTier, amount: quote.final, basis: `Phone / tablet / computer rate, ${count}` };
  }
  const airItem = airItemFor(item);
  const quote = airQuote(airItem, Number.MIN_VALUE, Math.max(weight, cbm * airVolumetricFactor), device ? pieces : 1);
  return {
    packageName: "Air Freight",
    amount: quote.final,
    basis: device ? `${peso(quote.rate)} per ${device} × ${pieces}` : `${peso(quote.rate)} per kg × ${quote.billableWeight} kg`,
  };
}
