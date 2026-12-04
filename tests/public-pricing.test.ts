import assert from "node:assert/strict";
import test from "node:test";
import { seaQuote } from "../lib/admin/quotation-pricing";
import { cbmFromBox, itemStatus, otherItem, publicEstimate, publicItems, quoteRequestMessage, whatsappLink } from "../lib/public-pricing";

test("public sea estimate matches the admin quotation (₱30 transfer fee inside)", () => {
  const admin = seaQuote("LOW VALUE GOODS", 0.192, 30);
  assert.deepEqual(publicEstimate("sea", "Bags", 0.192, 30), { packageName: "KD Standard", amount: admin.final });
  assert.equal(admin.final, 1854);
});

test("small packages and density follow the admin tiers", () => {
  assert.deepEqual(publicEstimate("sea", "Clothes", 0.03, 5), { packageName: "KD Lite", amount: 780 });
  assert.deepEqual(publicEstimate("sea", "Furniture", 0.25, 45), { packageName: "KD Standard", amount: 2780 });
  assert.equal(publicEstimate("sea", "Hardware", 0.1, 100)?.packageName, "KD Max");
});

test("air uses billable weight and the item's air rate", () => {
  assert.deepEqual(publicEstimate("air", "Bags", 0.1, 10), { packageName: "Air Freight", amount: 17 * 500 + 30 });
  assert.deepEqual(publicEstimate("air", "Speakers", 0, 3.2), { packageName: "Air Freight", amount: 4 * 600 + 30 });
});

test("approval and unlisted items get no price", () => {
  assert.equal(itemStatus("Batteries"), "approval");
  assert.equal(itemStatus("Mobile phones"), "approval");
  assert.equal(itemStatus(otherItem), "unlisted");
  assert.equal(itemStatus("perfume"), "unlisted");
  assert.equal(itemStatus("bags"), "ok");
  assert.equal(itemStatus(""), "missing");
  assert.equal(publicEstimate("sea", "Batteries", 1, 10), null);
  assert.equal(publicEstimate("sea", otherItem, 1, 10), null);
});

test("item list has no categories and is sorted", () => {
  assert.ok(publicItems.includes("Bags"));
  assert.ok(!publicItems.some((name) => /GOODS|COMMODITIES|SENSITIVE/.test(name)));
  assert.deepEqual([...publicItems], [...publicItems].sort((a, b) => a.localeCompare(b)));
});

test("box size to CBM and the ready-made message", () => {
  assert.equal(cbmFromBox(60, 40, 40, 2), 0.192);
  assert.equal(cbmFromBox(60, 0, 40, 2), 0);
  const text = quoteRequestMessage({ item: otherItem, service: "sea", cbm: 0.5 });
  assert.match(text, /\[my item\]/);
  assert.match(whatsappLink(text), /^https:\/\/wa\.me\/639199323077\?text=Hi%20KargoDoor/);
});
