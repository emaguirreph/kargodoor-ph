// Website estimate = the admin quotation price, from the same engine
// (lib/admin/quotation-pricing.ts): Low Value sea / Ordinary air, ₱30 transfer
// fee inside, whole pesos rounded up. Em, 2026-12-13: "make sure we follow admin".
import { airQuote, seaQuote } from "./admin/quotation-pricing";

export function getSeaEstimate(cbm: number, weight: number) {
  const quote = seaQuote("LOW VALUE GOODS", cbm, weight);
  return { packageName: quote.packageTier, amount: quote.final };
}

/** weight = billable weight (the higher of actual weight or CBM × 167). */
export function getAirEstimate(weight: number) {
  // CBM 0 is fine here: the caller already picked the higher weight.
  const quote = airQuote("Ordinary Items", Number.MIN_VALUE, weight, 1);
  return { packageName: "Air Freight", amount: quote.final };
}
