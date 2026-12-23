// Example prices for the public guides. They come from the same engine as the
// website calculator, so an example can never disagree with the calculator.
import { airVolumetricFactor, seaBulkRates, seaRates, transferFeePesos } from "./admin/quotation-pricing";
import { getAirEstimate, getSeaEstimate } from "./shipping-estimate";

export const pesos = (amount: number) => `₱${amount.toLocaleString("en-PH")}`;
export const cbmOf = (l: number, w: number, h: number, boxes = 1) => Math.round(l * w * h * boxes) / 1_000_000;

/** Estimated sea total for low value goods, transfer fee included. */
export const seaTotal = (cbm: number, kg: number) => getSeaEstimate(cbm, kg).amount;
/** Estimated air total for ordinary goods, transfer fee included. */
export const airTotal = (cbm: number, kg: number) => getAirEstimate(Math.max(kg, cbm * airVolumetricFactor)).amount;

export const seaCbmRate = pesos(seaRates["LOW VALUE GOODS"].cbmRate);
export const seaBulkRate = pesos(seaBulkRates["LOW VALUE GOODS"]!);
export const seaKiloRate = pesos(seaRates["LOW VALUE GOODS"].densityRate!);
export const transferFee = pesos(transferFeePesos);
