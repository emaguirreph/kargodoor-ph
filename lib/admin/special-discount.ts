import { AdminError } from "./security";
import { pesos } from "./ui";

/**
 * Special discount (Em, 2026-11-17): any % off the KargoDoor base fee
 * (e.g. 10, 12.5, 20).
 *
 * - The ₱30 transfer fee inside the shipping fee is never discounted; it pays
 *   real bank fees.
 * - A discount may not leave less than 10% gross margin: (shipping fee after
 *   discount + additional fee − Ni Hao cost) / (shipping fee after discount +
 *   additional fee). The additional fee counts because it pays for Ni Hao's
 *   extra charge, which is inside the Ni Hao cost.
 * - shipping_charge holds what the customer pays AFTER the discount, so every
 *   total, payment, margin and profit already uses the discounted amount. The
 *   fee before the discount is shipping_charge + discount_amount.
 */
export const minGrossMargin = 0.1;

/** "10", "12.5" */
export const percentNumber = (percent: unknown) => String(Math.round(Number(percent) * 100) / 100);
/** "Special discount 12.5%"; a peso discount (no percent, Em 2026-12-19) is just "Special discount". */
export const discountLabel = (percent: unknown) =>
  Number(percent) > 0 ? `Special discount ${percentNumber(percent)}%` : "Special discount";

const toCentavos = (value: unknown) => Number(value ?? 0) || 0;
const baseFee = (grossCharge: number, transferFee: unknown) =>
  Math.max(grossCharge - Math.min(Math.max(toCentavos(transferFee), 0), grossCharge), 0);

/** Discount in centavos, rounded to a whole peso, on the base fee (fee before discount minus the transfer fee). */
export function discountAmount(grossCharge: number, transferFee: unknown, percent: number) {
  if (!(percent > 0)) return 0;
  return Math.round((baseFee(grossCharge, transferFee) * percent) / 100 / 100) * 100;
}

/** Gross margin after the discount, as a fraction; null when there is no Ni Hao cost or no charge. */
export function grossMargin(netCharge: number, niHaoCost: unknown) {
  if (niHaoCost === null || niHaoCost === undefined || niHaoCost === "" || !(netCharge > 0)) return null;
  return (netCharge - Number(niHaoCost)) / netCharge;
}

const amountMarginOk = (grossCharge: number, amount: number, niHaoCost: unknown, additionalFee = 0) => {
  const margin = grossMargin(grossCharge - amount + additionalFee, niHaoCost);
  return margin !== null && margin >= minGrossMargin - 1e-9;
};
const marginOk = (grossCharge: number, transferFee: unknown, percent: number, niHaoCost: unknown, additionalFee = 0) =>
  amountMarginOk(grossCharge, discountAmount(grossCharge, transferFee, percent), niHaoCost, additionalFee);

/** Most a peso discount can be (centavos, whole pesos) while keeping 10% gross margin; never more than the base fee. */
export function maxDiscountAmount(grossCharge: number, transferFee: unknown, niHaoCost: unknown, additionalFee = 0) {
  const base = baseFee(grossCharge, transferFee);
  if (!base || niHaoCost === null || niHaoCost === undefined || niHaoCost === "") return 0;
  let amount = Math.floor((grossCharge + additionalFee - Number(niHaoCost) / (1 - minGrossMargin)) / 100) * 100;
  amount = Math.min(Math.max(amount, 0), Math.floor(base / 100) * 100);
  while (amount > 0 && !amountMarginOk(grossCharge, amount, niHaoCost, additionalFee)) amount -= 100;
  return amount;
}

export const percentText = (fraction: number) => `${(fraction * 100).toFixed(1).replace(/\.0$/, "")}%`;

/**
 * Highest discount % (to 0.5%) that keeps at least 10% gross margin; 0 when
 * none fits or the Ni Hao cost is missing.
 */
export function maxDiscountPercent(grossCharge: number, transferFee: unknown, niHaoCost: unknown, additionalFee = 0) {
  const base = baseFee(grossCharge, transferFee);
  if (!base || niHaoCost === null || niHaoCost === undefined || niHaoCost === "") return 0;
  // Margin ≥ 10% means the income after discount ≥ Ni Hao cost / 0.9.
  const room = grossCharge + additionalFee - Number(niHaoCost) / (1 - minGrossMargin);
  let percent = Math.floor(((room / base) * 100) * 2) / 2;
  percent = Math.min(Math.max(percent, 0), 99.5);
  while (percent > 0 && !marginOk(grossCharge, transferFee, percent, niHaoCost, additionalFee)) percent -= 0.5;
  return percent;
}

/**
 * Applies the special discount to the fee before discount: either a typed %
 * of the base fee, or a typed peso amount (Em, 2026-12-19: "just add 1200
 * discount"). A peso discount saves with percent 0.
 *
 * Throws when there is no Ni Hao cost to check the margin against, or when
 * the discount would leave less than 10% gross margin, unless the admin ticked
 * "save anyway" (allowLowMargin).
 */
export function applySpecialDiscount(input: {
  grossCharge: number;
  transferFee: unknown;
  percent: number;
  /** Peso discount in centavos; used instead of percent when above 0. */
  amount?: number;
  niHaoCost: unknown;
  /** Additional fee the customer pays on top (centavos); counts as income in the margin. */
  additionalFee?: number;
  /** Admin confirmed saving with less than 10% gross margin. */
  allowLowMargin?: boolean;
}): { percent: number; amount: number; netCharge: number } {
  const extra = Number(input.additionalFee ?? 0) || 0;
  const typedAmount = Math.round(Number(input.amount ?? 0) || 0);
  const percent = typedAmount > 0 ? 0 : Number(input.percent) || 0;
  if (!(percent > 0) && !(typedAmount > 0)) return { percent: 0, amount: 0, netCharge: input.grossCharge };
  if (percent >= 100) throw new AdminError("The special discount must be below 100%.");
  const base = baseFee(input.grossCharge, input.transferFee);
  if (typedAmount > base)
    throw new AdminError(`A ${pesos(typedAmount)} special discount is more than the ${pesos(base)} base fee (the ₱30 transfer fee is never discounted).`);
  if (input.niHaoCost === null || input.niHaoCost === undefined || input.niHaoCost === "")
    throw new AdminError("Enter the Ni Hao cost before giving a special discount, so the 10% minimum margin can be checked.");
  const amount = typedAmount > 0 ? typedAmount : discountAmount(input.grossCharge, input.transferFee, percent);
  const netCharge = input.grossCharge - amount;
  if (!input.allowLowMargin && !amountMarginOk(input.grossCharge, amount, input.niHaoCost, extra)) {
    const margin = grossMargin(netCharge + extra, input.niHaoCost);
    const what = typedAmount > 0 ? `A ${pesos(amount)} special discount` : `A ${percentNumber(percent)}% special discount (${pesos(amount)} off)`;
    const bestPercent = maxDiscountPercent(input.grossCharge, input.transferFee, input.niHaoCost, extra);
    const bestAmount = maxDiscountAmount(input.grossCharge, input.transferFee, input.niHaoCost, extra);
    const most = typedAmount > 0
      ? bestAmount ? `The most you can give on this shipment is ${pesos(bestAmount)}.` : "This shipment's margin is too thin for any special discount."
      : bestPercent ? `The most you can give on this shipment is ${percentNumber(bestPercent)}%.` : "This shipment's margin is too thin for any special discount.";
    throw new AdminError(
      `${what} leaves ${margin === null ? "no" : percentText(margin)} gross margin. The minimum is 10%. ${most} To give it anyway, go back, tick "Save anyway" under the discount and save again.`,
    );
  }
  return { percent, amount, netCharge };
}
