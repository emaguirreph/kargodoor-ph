import assert from "node:assert/strict";
import test from "node:test";
import { getAirEstimate, getSeaEstimate } from "../lib/shipping-estimate.mjs";

test("small-package rates remain the minimum when the density charge is lower", () => {
  assert.deepEqual(getSeaEstimate(0.05, 24), {
    packageName: "KD Lite",
    amount: 780,
  });
});

test("small-package density charges become KD Max only when they exceed the minimum", () => {
  assert.deepEqual(getSeaEstimate(0.05, 40), {
    packageName: "KD Max",
    amount: 950,
  });
});

test("air estimates round billable weight up to the next whole kilogram", () => {
  assert.deepEqual(getAirEstimate(16.7), {
    packageName: "Air Freight",
    amount: 8530,
  });
});

test("sea estimate matches the admin Low Value rates, 3+ CBM rate included", () => {
  assert.deepEqual(getSeaEstimate(1, 100), { packageName: "KD Standard", amount: 9530 });
  assert.deepEqual(getSeaEstimate(3, 100), { packageName: "KD Standard", amount: 26997 + 30 });
  assert.deepEqual(getSeaEstimate(0.1, 10), { packageName: "KD Plus", amount: 1529 });
});
