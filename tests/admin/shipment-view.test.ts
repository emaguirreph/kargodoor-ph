import { test } from "node:test";
import assert from "node:assert/strict";
import { shipmentNextStep, shipmentTabs } from "../../lib/admin/shipment-view";

const base = { status: "China Warehouse", archived: false, receivedInChina: true, measured: false, deliveredDate: false, customerBalance: 78000, niHaoPaid: false, riderUnpaid: false };

test("next step follows the shipment from China to delivered", () => {
  assert.match(shipmentNextStep(base).text, /China warehouse\. Waiting for the Malabon measurement, then record the verified CBM/);
  assert.match(shipmentNextStep({ ...base, receivedInChina: false }).text, /Enter the CH warehouse received date/);
  assert.match(shipmentNextStep({ ...base, status: "Awaiting Supplier Dispatch" }).text, /Waiting for the supplier/);
  assert.match(shipmentNextStep({ ...base, status: "Sea Transit" }).text, /on the way to Manila/);

  const malabon = { ...base, status: "Malabon Warehouse" };
  assert.match(shipmentNextStep(malabon).text, /Record the verified CBM/);
  assert.match(shipmentNextStep({ ...malabon, measured: true }).text, /Collect ₱780\.00 from the customer/);
  assert.match(shipmentNextStep({ ...malabon, measured: true, customerBalance: null }).text, /Enter the KargoDoor charge/);
  assert.match(shipmentNextStep({ ...malabon, measured: true, customerBalance: 0 }).text, /Pay Ni Hao/);
  assert.match(shipmentNextStep({ ...malabon, measured: true, customerBalance: 0, niHaoPaid: true }).text, /set the status to Delivered/);
});

test("only a delivered and fully paid, cancelled or archived shipment is done", () => {
  const delivered = { ...base, status: "Delivered", measured: true, customerBalance: 0, niHaoPaid: true, deliveredDate: true };
  assert.equal(shipmentNextStep(delivered).done, true);
  assert.equal(shipmentNextStep({ ...delivered, measured: false }).done, true);
  assert.equal(shipmentNextStep({ ...delivered, niHaoPaid: false }).done, false);
  assert.match(shipmentNextStep({ ...delivered, riderUnpaid: true }).text, /Record the delivery paid to the rider/);
  assert.equal(shipmentNextStep({ ...delivered, customerBalance: 100 }).done, false);
  assert.equal(shipmentNextStep({ ...delivered, deliveredDate: false }).done, false);
  assert.equal(shipmentNextStep({ ...base, status: "Cancelled" }).done, true);
  assert.equal(shipmentNextStep({ ...base, archived: true }).done, true);
});

test("the first tab is open and every tab has a panel", () => {
  const html = shipmentTabs([{ key: "overview", label: "Overview", body: "A" }, { key: "money", label: "Money", body: "B" }]);
  assert.equal(html.match(/ checked/g)?.length, 1);
  assert.match(html, /id="tab-overview" checked/);
  assert.match(html, /data-tab="money">B</);
});
