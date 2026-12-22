import { test } from "node:test";
import assert from "node:assert/strict";
import { shipmentNextStep, shipmentTabs } from "../../lib/admin/shipment-view";
import { recommendVehicle } from "../../lib/admin/delivery-vehicle";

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

const cargo = (cbm: unknown, weightKg: unknown, more = {}) =>
  recommendVehicle({ cbm, weightKg, verifiedCbm: null, verifiedWeightKg: null, ...more });

test("recommended vehicle: smallest one that takes both the size and the weight", () => {
  const cases: Array<[number, number, string]> = [
    [0.08, 20, "Motorcycle"],
    [0.08, 20.1, "200 kg Sedan"],
    [0.9, 45, "600 kg 7-seater SUV/Minivan"],
    [0.3, 150, "200 kg Sedan"],
    [0.8, 150, "300 kg Small Crossover SUV"],
    [1.5, 45, "600 kg 7-seater SUV/Minivan"],
    [0.9, 700, "800 kg Pickup"],
    [1.5, 700, "1000 kg L300 / Cargo Van"],
    [2.41, 100, "2000 kg FB-type Long Van"],
    [13, 3000, "3000 kg 6W Aluminum Van"],
    [14, 3000, "5000 kg 6W Large Aluminum Van"],
    [20, 3000, "7000 kg 6W FWD Aluminum Van"],
    [30, 3000, "12000 kg 10W Wing Van"],
    [90, 3000, "12000 kg 10W Wing Van, 3 trips"],
  ];
  for (const [cbm, kg, vehicle] of cases) assert.equal(cargo(cbm, kg)?.vehicle, vehicle);
  assert.equal(cargo(null, ""), null);
  assert.equal(cargo(0, 0), null);
});

test("recommended vehicle: verified size first, then declared, and says which", () => {
  const verified = cargo(0.05, 10, { verifiedCbm: 1.5, verifiedWeightKg: 700 });
  assert.equal(verified?.vehicle, "1000 kg L300 / Cargo Van");
  assert.equal(verified?.reason, "1.5 CBM, 700 kg · verified");
  assert.match(cargo(0.05, 10)!.reason, /^0\.05 CBM, 10 kg · declared/);
  assert.match(cargo(0.05, 10, { verifiedCbm: 0.06 })!.reason, /^0\.06 CBM, 10 kg · partly verified/);
  assert.match(cargo(0.05, null)!.reason, /weight not entered yet/);
});

test("recommended vehicle: a long box moves up to a vehicle it fits in", () => {
  assert.equal(cargo(0.05, 10, { grossDimensions: "40 × 30 × 40 cm" })?.vehicle, "Motorcycle");
  const long = cargo(0.05, 10, { grossDimensions: "20 x 200 x 12 cm" });
  assert.equal(long?.vehicle, "600 kg 7-seater SUV/Minivan");
  assert.match(long!.reason, /box is 200 × 20 × 12 cm/);
  const tooLong = cargo(0.05, 10, { grossDimensions: "11 x 0.1 x 0.1 m" });
  assert.equal(tooLong?.vehicle, "Too long for Lalamove, ask a trucking company");
  assert.match(tooLong!.reason, /box is 1100/);
  assert.doesNotMatch(tooLong!.reason, /wing vans/);
  assert.equal(cargo(0.05, 10, { grossDimensions: "about 2 meters" })?.vehicle, "Motorcycle");
});
