import assert from "node:assert/strict";
import { test } from "node:test";
import { applySpecialDiscount, discountAmount, discountLabel, maxDiscountAmount, maxDiscountPercent } from "../../lib/admin/special-discount";
import { invoiceMessages } from "../../lib/admin/customer-messages";

test("special discount is any % off the base fee, never the ₱30 transfer fee", () => {
  assert.equal(discountAmount(53000, 3000, 10), 5000);
  assert.equal(discountAmount(53000, 3000, 20), 10000);
  assert.equal(discountAmount(53000, 3000, 0), 0);
  assert.equal(discountAmount(53000, 3000, 12.5), 6300); // ₱62.50 → ₱63
  // Rounded to a whole peso: 10% of ₱1,234.50 base = ₱123.45 → ₱123.
  assert.equal(discountAmount(126450, 3000, 10), 12300);
});

test("special discount keeps at least 10% gross margin", () => {
  // Air, ₱530 charge, Ni Hao ₱350: 20% off leaves (₱430 − ₱350) / ₱430 = 18.6%.
  assert.deepEqual(applySpecialDiscount({ grossCharge: 53000, transferFee: 3000, percent: 20, niHaoCost: 35000 }), { percent: 20, amount: 10000, netCharge: 43000 });
  assert.equal(maxDiscountPercent(53000, 3000, 35000), 28);
  assert.equal(applySpecialDiscount({ grossCharge: 53000, transferFee: 3000, percent: 12.5, niHaoCost: 35000 }).netCharge, 46700);
  // Sea, 0.36 CBM: ₱3,630 vs Ni Hao ₱3,060. 10% off (₱360) leaves 6.4%, below 10%; 6% is the most.
  assert.throws(() => applySpecialDiscount({ grossCharge: 363000, transferFee: 3000, percent: 10, niHaoCost: 306000 }), /leaves 6.4% gross margin.*most you can give on this shipment is 6%/);
  assert.equal(maxDiscountPercent(363000, 3000, 306000), 6);
  // Margin already under 10%: no discount at all.
  assert.throws(() => applySpecialDiscount({ grossCharge: 340000, transferFee: 3000, percent: 1, niHaoCost: 306000 }), /too thin/);
  assert.equal(maxDiscountPercent(340000, 3000, 306000), 0);
  // 20% too much: says the most allowed (₱1,030 vs Ni Hao ₱750 → 19.5%).
  assert.throws(() => applySpecialDiscount({ grossCharge: 103000, transferFee: 3000, percent: 20, niHaoCost: 75000 }), /leaves 9.6% gross margin.*most you can give on this shipment is 19.5%/);
  assert.equal(applySpecialDiscount({ grossCharge: 103000, transferFee: 3000, percent: 19.5, niHaoCost: 75000 }).amount, 19500);
  // No Ni Hao cost: can't check, so no discount.
  assert.throws(() => applySpecialDiscount({ grossCharge: 53000, transferFee: 3000, percent: 10, niHaoCost: null }), /Enter the Ni Hao cost/);
  // No discount needs no Ni Hao cost.
  assert.deepEqual(applySpecialDiscount({ grossCharge: 53000, transferFee: 3000, percent: 0, niHaoCost: null }), { percent: 0, amount: 0, netCharge: 53000 });
});

test("invoice message shows the fee before discount and the discount only when there is one", () => {
  const [, , withDiscount] = invoiceMessages({ customerName: "Ana", shippingFee: 48000, discount: 5000, discountLabel: "Special discount 10%", total: 48000 })[0]!;
  assert.match(withDiscount, /Shipping Fee: ₱530\nSpecial discount 10%: -₱50\n💰 Total Due: ₱480/);
  const [, , plain] = invoiceMessages({ customerName: "Ana", shippingFee: 53000, total: 53000 })[0]!;
  assert.match(plain, /💰 Total Due: ₱530/);
  assert.doesNotMatch(plain, /Shipping Fee/);
  assert.ok(!/discount/i.test(plain));
});

test("special discount label keeps the typed percent", () => {
  assert.equal(discountLabel(12.5), "Special discount 12.5%");
  assert.equal(discountLabel(10), "Special discount 10%");
});

test("additional fee counts as income in the 10% margin check", () => {
  // Air ₱530, Ni Hao ₱350 + 100 RMB (≈₱800) = ₱1,150; customer also pays ₱850 large-shipment fee.
  // Without the fee there is no margin at all; with it, (₱1,380 − ₱1,150) / ₱1,380 = 16.7% before discount.
  assert.equal(maxDiscountPercent(53000, 3000, 115000), 0);
  // 20% off (₱100) leaves (₱1,280 − ₱1,150) / ₱1,280 = 10.2%; 25% would go under.
  assert.equal(maxDiscountPercent(53000, 3000, 115000, 85000), 20);
  assert.throws(() => applySpecialDiscount({ grossCharge: 53000, transferFee: 3000, percent: 25, niHaoCost: 115000, additionalFee: 85000 }), /most you can give on this shipment is 20%/);
});

test("invoice message names the additional fee", () => {
  const [, , body] = invoiceMessages({ customerName: "Ana", shippingFee: 53000, otherCharge: 85000, otherChargeLabel: "Large shipment fee", total: 138000 })[0]!;
  assert.match(body, /Large shipment fee: ₱850\n💰 Total Due: ₱1,380/);
});

test("special discount can be a typed peso amount (Em 2026-12-19: 1200 off)", () => {
  // Sea ₱10,030 charge, Ni Hao ₱7,000: ₱1,200 off leaves (₱8,830 − ₱7,000) / ₱8,830 = 20.7%.
  assert.deepEqual(applySpecialDiscount({ grossCharge: 1003000, transferFee: 3000, percent: 0, amount: 120000, niHaoCost: 700000 }), { percent: 0, amount: 120000, netCharge: 883000 });
  // A peso amount wins over a percent.
  assert.equal(applySpecialDiscount({ grossCharge: 1003000, transferFee: 3000, percent: 10, amount: 120000, niHaoCost: 700000 }).percent, 0);
  // Never more than the base fee: the ₱30 transfer fee is not discounted.
  assert.throws(() => applySpecialDiscount({ grossCharge: 53000, transferFee: 3000, percent: 0, amount: 51000, niHaoCost: 0 }), /more than the ₱500\.00 base fee/);
  // Most in pesos that keeps 10%: ₱10,030 − ₱7,000 / 0.9 = ₱2,252.
  assert.equal(maxDiscountAmount(1003000, 3000, 700000), 225200);
  assert.throws(() => applySpecialDiscount({ grossCharge: 1003000, transferFee: 3000, percent: 0, amount: 300000, niHaoCost: 700000 }), /₱3,000\.00 special discount leaves 0.4% gross margin.*most you can give on this shipment is ₱2,252\.00.*Save anyway/);
  assert.equal(discountLabel(0), "Special discount");
});

test("below 10% margin saves only when the admin ticks Save anyway", () => {
  const low = { grossCharge: 363000, transferFee: 3000, percent: 0, amount: 36000, niHaoCost: 306000 };
  assert.throws(() => applySpecialDiscount(low), /leaves 6.4% gross margin/);
  assert.deepEqual(applySpecialDiscount({ ...low, allowLowMargin: true }), { percent: 0, amount: 36000, netCharge: 327000 });
  assert.equal(applySpecialDiscount({ ...low, amount: 0, percent: 10, allowLowMargin: true }).amount, 36000);
  // Still needs a Ni Hao cost to know the margin.
  assert.throws(() => applySpecialDiscount({ ...low, niHaoCost: null, allowLowMargin: true }), /Enter the Ni Hao cost/);
});
