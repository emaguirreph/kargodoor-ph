// Numbers and choices for the free Landed Cost Guide (/landed-cost-guide). Every price comes from
// lib/admin/quotation-pricing.ts, so the guide follows the admin. The PDF is a saved copy of the page:
// rebuild it when a rate changes (scripts/build-landed-cost-pdf.mjs; test:landed-cost-guide says when).
import { airPerKgRates, airPieceRates, seaBulkRates, seaRates, seaRatesDec2026Date, type SeaCategory } from "./admin/quotation-pricing";
import { airTotal, cbmOf, pesos, seaTotal } from "./rate-examples";

export const GUIDE_SOURCE = "Lead Magnet";
export const GUIDE_PATH = "/landed-cost-guide/read";
export const GUIDE_PDF = "/assets/guides/kargodoor-landed-cost-guide.pdf";

/** When the visitor plans to ship. Shows in the lead's notes, so the ready buyers get called first. */
export const GUIDE_TIMING = ["This month", "In 1 to 3 months", "Just learning for now"] as const;
export type GuideTiming = (typeof GUIDE_TIMING)[number];

export const ratesDate = new Date(`${seaRatesDec2026Date}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "long", day: "numeric", year: "numeric" });

const seaNames: [SeaCategory, string, string][] = [
  ["LOW VALUE GOODS", "Low value", "Bags, clothes, shoes, beddings, household wares"],
  ["VOLUME GOODS", "Volume", "Office and school supplies, pet supplies, umbrellas"],
  ["COMMODITIES", "Commodities", "Appliances, furniture, toys, LED lights"],
  ["HIGH VALUE", "High value", "Machines, power tools, watches, TVs"],
  ["MOBILE / COMPUTERS / TABLETS", "Gadgets", "Phones, computers, tablets and their parts"],
  ["SENSITIVE - CHEMICALS", "Chemicals", "Ask us first"],
  ["SENSITIVE - BATTERIES", "Batteries", "Ask us first"],
];
export const seaRows = seaNames.map(([key, name, items]) => ({
  name, items,
  perCbm: pesos(seaRates[key].cbmRate) + (key === "MOBILE / COMPUTERS / TABLETS" ? " + ₱250/unit" : ""),
  bulk: seaBulkRates[key] ? pesos(seaBulkRates[key]) : "Same",
  perKg: pesos(seaRates[key].densityRate!),
}));

export const airRows = [
  ["Ordinary items", `${pesos(airPerKgRates.ordinary)} per kg`],
  ["Liquid, powder, food, computer parts, electronics", `${pesos(airPerKgRates.restricted)} per kg`],
  ["Medicine and food supplements", `${pesos(airPerKgRates.medicine)} per kg`],
  ["Mobile phones", `${pesos(airPieceRates["Mobile Phones"]!)} per piece`],
  ["Tablets", `${pesos(airPieceRates.Tablets!)} per piece`],
  ["Laptops", `${pesos(airPieceRates["Laptop Computers"]!)} per piece`],
] as const;

/** Worked example. The product price and the seller's delivery fee are made up, and the guide says so. */
const pieces = 50, price = 160, chinaDelivery = 200, cbm = cbmOf(50, 40, 40, 2), kg = 20;
const goods = pieces * price;
const sea = seaTotal(cbm, kg), air = airTotal(cbm, kg);
export const each = (amount: number) => `₱${amount.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const feeShare = 0.1, profitShare = 0.25;
const seaEach = (goods + chinaDelivery + sea) / pieces, airEach = (goods + chinaDelivery + air) / pieces;
export const example = {
  pieces, price, chinaDelivery, cbm, kg, goods, sea, air, seaEach, airEach,
  seaAll: goods + chinaDelivery + sea, airAll: goods + chinaDelivery + air,
  feePercent: feeShare * 100, profitPercent: profitShare * 100,
  /** Rounded up to a whole peso so the target profit is kept. */
  sellAt: Math.ceil(seaEach / (1 - feeShare - profitShare)),
};
