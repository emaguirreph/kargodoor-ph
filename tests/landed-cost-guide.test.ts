import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import { airRows, example, GUIDE_PATH, GUIDE_PDF, GUIDE_SOURCE, ratesDate, seaRows } from "../lib/landed-cost-guide";
import { followupEmail, inquiryEmail, type LeadForEmail } from "../lib/leads/lead-emails";
import { guideAlertMessage } from "../lib/leads/notify";
import { leadItem, leadMessages } from "../lib/admin/leads";

// The PDF is a saved copy. If this fails because a rate changed: update the numbers here, then
// run scripts/build-landed-cost-pdf.mjs so the PDF matches the website again.
test("the PDF still has today's rates", () => {
  assert.ok(existsSync(`public${GUIDE_PDF}`));
  assert.equal(ratesDate, "December 4, 2026");
  assert.deepEqual(seaRows.map((row) => [row.perCbm, row.bulk, row.perKg]), [
    ["₱9,500", "₱8,999", "₱23"], ["₱10,000", "₱9,499", "₱24"], ["₱11,000", "₱10,599", "₱26"], ["₱12,000", "Same", "₱29"],
    ["₱12,500 + ₱250/unit", "Same", "₱30"], ["₱14,500", "Same", "₱35"], ["₱17,500", "Same", "₱42"],
  ]);
  assert.deepEqual(airRows.map((row) => row[1]), ["₱500 per kg", "₱600 per kg", "₱650 per kg", "₱950 per piece", "₱1,200 per piece", "₱2,800 per piece"]);
});

test("worked example adds up", () => {
  assert.deepEqual([example.sea, example.air], [1730, 13530]);
  assert.equal(example.seaEach, 198.6);
  assert.equal(example.airEach, 434.6);
  assert.equal(example.sellAt, 306);
  assert.ok(example.sellAt * 0.65 >= example.seaEach);
});

const lead: LeadForEmail = {
  id: "g", full_name: "Maria Santos", email: "maria@example.com", service_type: "Sea Freight", cbm: 0.001, weight_kg: 0.001, estimated_rate: 0,
  source: GUIDE_SOURCE, notes: "LANDED COST GUIDE (no shipping size yet) · Item: Tumblers · Plans to ship: This month",
};

test("guide leads never see an estimate they did not ask for", () => {
  for (const email of [inquiryEmail(lead), followupEmail(lead)]) {
    assert.match(email.text, new RegExp(`kargodoorph\\.com${GUIDE_PATH}`));
    assert.match(email.text, /💚💙 KargoDoor PH$/);
    assert.doesNotMatch(`${email.subject} ${email.text}`, /₱0|0\.001|Your estimate was/);
  }
  const messages = leadMessages(lead as never);
  assert.equal(leadItem(lead as never), "Tumblers");
  assert.match(messages[0].body, /Landed Cost Guide/);
  for (const message of messages) assert.doesNotMatch(message.body, /₱0|0\.001|Shipping Calculator|estimate/);
});

test("team alert shows when the buyer plans to ship", () => {
  const raw = guideAlertMessage({ leadCode: "KD-LEAD-000001", fullName: "Maria", phone: "0917", email: "m@x.com", item: "Tumblers", timing: "This month" });
  assert.match(raw, /Subject: New guide lead KD-LEAD-000001: Maria \(This month\)/);
});
