import assert from "node:assert/strict";
import test from "node:test";
import { airQuote, seaQuote } from "../lib/admin/quotation-pricing";
import { niHaoAirPieceRates } from "../lib/admin/nihao-pricing";
import { bookingEstimate, bookingInput } from "../lib/bookings";
import { airItemFor, piecesFromText, specialHandling } from "../lib/item-match";
import { getAirEstimate, getEstimate, getSeaEstimate } from "../lib/shipping-estimate";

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

test("website estimates are whole pesos, rounded up, with the ₱30 transfer fee inside", () => {
  // 0.333 CBM × ₱9,500 = ₱3,163.50 + ₱30 = ₱3,193.50 → ₱3,194
  assert.deepEqual(getSeaEstimate(0.333, 60), { packageName: "KD Standard", amount: 3194 });
  // 0.47 CBM × ₱9,500 = ₱4,465 + ₱30 = ₱4,495 (already whole, unchanged)
  assert.deepEqual(getSeaEstimate(0.47, 80), { packageName: "KD Standard", amount: 4495 });
  // KD Max: 41.3 kg × ₱23 = ₱949.90 + ₱30 = ₱979.90 → ₱980
  assert.deepEqual(getSeaEstimate(0.05, 41.3), { packageName: "KD Max", amount: 980 });
});

// A client was quoted ₱530 on the website and ₱1,000 on Messenger for one phone by air (2026-12-29).
test("air: phones, tablets and laptops use the admin per-piece rate, whatever they weigh", () => {
  const air = (item: string, pieces: number, weight = 0.5) => getEstimate({ service: "air", item, cbm: 0.001, weight, pieces });
  assert.deepEqual(air("phone", 1), { packageName: "Air Freight", amount: 980, basis: "₱950 per phone × 1" });
  assert.equal(air("iPhone 15 Pro", 3).amount, airQuote("Mobile Phones", 0, 0, 3).final);
  assert.equal(air("iPad", 2).amount, airQuote("Tablets", 0, 0, 2).final);
  assert.equal(air("Gaming laptop", 1, 3).amount, airQuote("Laptop Computers", 0, 0, 1).final);
  assert.throws(() => getEstimate({ service: "air", item: "phone", cbm: 0.001, weight: 1 }), /How many phones/);
});

test("no device is quoted below what Ni Hao charges us", () => {
  for (const [item, airItem] of [["phone", "Mobile Phones"], ["tablet", "Tablets"], ["laptop", "Laptop Computers"]] as const)
    assert.ok(getEstimate({ service: "air", item, cbm: 0.001, weight: 1, pieces: 1 }).amount > niHaoAirPieceRates[airItem]!, item);
});

test("sea: phones, tablets and computers use the admin device rate", () => {
  for (const item of ["Mobile phones", "Tablets", "Computers"])
    assert.equal(getEstimate({ service: "sea", item, cbm: 0.01, weight: 1, pieces: 2 }).amount, seaQuote("MOBILE / COMPUTERS / TABLETS", 0.01, 1, 2).final, item);
  assert.deepEqual(getEstimate({ service: "sea", item: "Phone cases", cbm: 0.01, weight: 1 }), getSeaEstimate(0.01, 1));
});

test("air: electronics, liquids, food and medicine use their own per-kilo rate; the rest stays ₱500", () => {
  const air = (item: string) => getEstimate({ service: "air", item, cbm: 0.01, weight: 1.2 });
  assert.deepEqual(air("Shirts"), { packageName: "Air Freight", amount: 1030, basis: "₱500 per kg × 2 kg" });
  assert.equal(air("Bluetooth speakers").amount, 1230);
  assert.equal(air("Vitamins").amount, 1330);
});

test("the item text is matched to the right admin item", () => {
  const items: Record<string, string[]> = {
    "Mobile Phones": ["phone", "Phones", "cellphone", "Cell phone", "CP", "iPhone 15", "iphone15 pro max", "smart phone", "Samsung Galaxy S24", "2 phones and charger", "Phone with free case", "Mobile phone w/ box"],
    Tablets: ["tablet", "iPad Air", "drawing tablet", "phone and tablet"],
    "Laptop Computers": ["laptop", "MacBook Pro", "Laptop + charger"],
    "Ordinary Items": ["Phone cases", "iPhone case", "case for phone", "phone holder", "phone and laptop stand", "laptop bag", "Clothes", "food containers", "spiral notebook", "dishwasher tablets", "phone tempered glass", "computer table", ""],
    "Liquid, Powder, Food, Computer Parts, Electronics": ["Phone charger", "earphones", "headphones", "microphone cable", "computer parts", "phone parts", "perfume", "desktop computer", "power bank"],
    "Medicine and Food Supplements": ["vitamin C tablets", "food supplements", "gamot"],
  };
  for (const [expected, list] of Object.entries(items)) for (const item of list) assert.equal(airItemFor(item), expected, item);
});

test("bookings price devices from the Quantity text", () => {
  for (const [text, n] of [["2 pcs", 2], ["3", 3], ["1,200 pcs · 5 boxes", 1200], ["1 box, 10 units", 10], ["1 box", 0], ["1.5 kg", 0], ["", 0]] as const) assert.equal(piecesFromText(text), n, text);
  const booking = (item: string, quantity: string) => bookingInput.safeParse({
    fullName: "Maria Santos", phone: "09171234567", email: "a@x.com", service: "air", deliveryMode: "pickup", item, quantity,
    cbm: 0, weight: 0.5, warehouse: "Not sure", supplier: "Shop", consent: true });
  const ok = booking("phone", "2 pcs");
  assert.ok(ok.success);
  assert.equal(bookingEstimate(ok.data).amount, 193000);
  assert.match(booking("phone", "1 box").error?.issues[0].message ?? "", /how many phones/);
  assert.ok(booking("Phone cases", "1 box").success);
});

test("phones, sensitive and prohibited items get no online price; ordinary goods still do", () => {
  const items: Record<string, string[]> = {
    sensitive: ["phone", "iPhone 15", "2 cellphones", "tablet", "Laptop", "desktop computer", "batteries", "Power bank", "e-bike", "perfume", "bottles of perfume", "box of batteries", "Liquid soap", "chemicals", "food", "Vitamins", "face cream", "Cosmetics", "makeup", "branded shoes", "branded bags", "box of vitamins", "sewing machine", "electric tools", "computer parts"],
    prohibited: ["vape", "Vapes and juice", "cigarettes", "guns", "ammunition", "fake Nike shoes", "replica bags", "ukay-ukay", "fireworks", "laser machine", "drugs"],
    none: ["Phone cases", "iPhone case", "laptop bag", "food containers", "perfume bottle", "makeup brush", "battery box", "coffee table", "Shirts", "Bags", "glue gun holder", "toy gun", "Kitchen organizers", "Bluetooth speakers", "motorcycle accessories", "motor parts", "Clothes", "furniture", "powder coated rack", "LED lights", "cream dress", "tempered glass"],
  };
  for (const [expected, list] of Object.entries(items)) for (const item of list) assert.equal(specialHandling(item) ?? "none", expected, item);
});
