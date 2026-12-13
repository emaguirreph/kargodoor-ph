import assert from "node:assert/strict";
import test from "node:test";
import { airQuote, seaQuote } from "../../lib/admin/quotation-pricing";
import { getAirEstimate, getSeaEstimate } from "../../lib/shipping-estimate.mjs";

// The website calculator must show the same amount as an admin quotation
// (Low Value sea / Ordinary air), whole pesos, ₱30 inside (Em, 2026-12-13).
const cbms = [0.005, 0.01, 0.03, 0.05, 0.08, 0.125, 0.126, 0.158175, 0.333, 0.47, 1, 1.234, 2.5, 2.9, 3, 4.2];
const densities = [50, 157, 300, 425, 426, 600, 1200];

test("sea: website estimate equals admin Low Value quote", () => {
  for (const cbm of cbms) for (const d of densities) {
    const weight = Math.round(cbm * d * 10) / 10 || 0.1;
    const admin = seaQuote("LOW VALUE GOODS", cbm, weight);
    const site = getSeaEstimate(cbm, weight);
    assert.equal(site.amount, admin.final, `cbm ${cbm} weight ${weight}`);
    assert.ok(Number.isInteger(admin.final), `whole peso for cbm ${cbm} weight ${weight}`);
  }
});

test("air: website estimate equals admin Ordinary quote", () => {
  for (const cbm of [0.01, 0.05, 0.158175, 0.4]) for (const weight of [0.4, 2.4, 16.7, 24.8, 80]) {
    const admin = airQuote("Ordinary Items", cbm, weight, 1);
    const site = getAirEstimate(Math.max(weight, cbm * 167));
    assert.equal(site.amount, admin.final, `cbm ${cbm} weight ${weight}`);
  }
});

test("wardrobe example: 0.158175 CBM, 24.8 kg", () => {
  assert.equal(seaQuote("LOW VALUE GOODS", 0.158175, 24.8).final, 1730);
  assert.equal(seaQuote("COMMODITIES", 0.158175, 24.8).final, 1770);
});
