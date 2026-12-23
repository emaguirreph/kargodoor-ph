import assert from "node:assert/strict";
import test from "node:test";
import { insights } from "../lib/insights";
import { airTotal, cbmOf, seaBulkRate, seaCbmRate, seaKiloRate, seaTotal } from "../lib/rate-examples";
import { kdPlusPrice } from "../lib/admin/quotation-pricing";
import { readFileSync } from "node:fs";

const pages = ["app/shipping-from-china-to-philippines/page.tsx", "app/small-package-shipping-china-to-philippines/page.tsx"];

test("examples match the calculator prices", () => {
  assert.equal(seaTotal(cbmOf(20, 20, 20), 1), 280);
  assert.equal(seaTotal(cbmOf(35, 35, 35), 1), 780);
  assert.equal(seaTotal(cbmOf(50, 50, 50), 1), kdPlusPrice + 30);
  assert.equal(seaTotal(cbmOf(50, 40, 40, 2), 20), 1730, "minimum charge applies");
  assert.equal(airTotal(cbmOf(30, 20, 15), 2), 1030);
  assert.equal(airTotal(cbmOf(40, 30, 30), 5), 3530, "volume weight rounded up");
});

test("typed starting prices are the current rates", () => {
  assert.deepEqual([seaCbmRate, seaBulkRate, seaKiloRate], ["₱9,500", "₱8,999", "₱23"]);
  for (const page of pages) assert.match(readFileSync(page, "utf8"), new RegExp(`₱${kdPlusPrice.toLocaleString("en-PH")}`));
});

test("articles have unique addresses and titles, and related links that exist", () => {
  const slugs = insights.map((post) => post.slug);
  assert.equal(new Set(slugs).size, slugs.length);
  assert.equal(new Set(insights.map((post) => post.seoTitle)).size, slugs.length);
  for (const post of insights) {
    assert.ok(post.description.length <= 165, `${post.slug} description is ${post.description.length} long`);
    for (const slug of post.related ?? []) assert.ok(slugs.includes(slug), `${post.slug} links to ${slug}`);
  }
});

test("nothing says customers pay before the cargo leaves", () => {
  assert.doesNotMatch(JSON.stringify(insights), /Magbayad, at aalis/);
});
