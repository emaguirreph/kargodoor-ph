// Recommended vehicle to collect or deliver cargo from Malabon, worked out from
// the saved measurements. Nothing is stored. To change the rules, edit the table.
//
// Names are from Em's Lalamove app (2026-12-22), smallest first, without the 10-hour rentals.
// kg and inside sizes are Lalamove's own (lalamove.com/en-ph/all-vehicle-pricing-detail, checked
// 2026-12-22). maxCbm is about 80% of the inside space, because boxes never pack perfectly.
// The 7000 kg height is listed as 4 m for Manila but 2.4 m elsewhere; 2.4 m is used.
export type DeliveryVehicle = { name: string; maxCbm: number; maxKg: number; insideCm: [number, number, number]; note?: string };

export const deliveryVehicles: DeliveryVehicle[] = [
  { name: "Motorcycle", maxCbm: 0.08, maxKg: 20, insideCm: [50, 50, 40] },
  { name: "3-wheel Sidecar", maxCbm: 1, maxKg: 100, insideCm: [180, 120, 60], note: "open sides, cover from rain" },
  { name: "200 kg Sedan", maxCbm: 0.33, maxKg: 200, insideCm: [100, 70, 60] },
  { name: "300 kg Small Crossover SUV", maxCbm: 0.86, maxKg: 300, insideCm: [120, 100, 90] },
  { name: "600 kg 7-seater SUV/Minivan", maxCbm: 2.2, maxKg: 600, insideCm: [210, 120, 110] },
  { name: "800 kg Pickup", maxCbm: 0.9, maxKg: 800, insideCm: [150, 150, 50] },
  { name: "1000 kg L300 / Cargo Van", maxCbm: 2.4, maxKg: 1000, insideCm: [210, 120, 120] },
  // The 2000 kg Aluminum Van has the same limits but a higher fare, so it is named as the alternative.
  { name: "2000 kg FB-type Long Van", maxCbm: 6.9, maxKg: 2000, insideCm: [300, 170, 170], note: "or 2000 kg Aluminum Van, same size" },
  { name: "3000 kg 6W Aluminum Van", maxCbm: 13, maxKg: 3000, insideCm: [430, 210, 180] },
  { name: "5000 kg 6W Large Aluminum Van", maxCbm: 16, maxKg: 5000, insideCm: [480, 210, 200] },
  // Entry hours below are the Malabon warehouse rules in the pickup message (customer-messages.ts).
  { name: "7000 kg 6W FWD Aluminum Van", maxCbm: 27, maxKg: 7000, insideCm: [640, 240, 220], note: "over 16 ft, not allowed at the warehouse 9 AM to 4 PM" },
  { name: "12000 kg 10W Wing Van", maxCbm: 44, maxKg: 12000, insideCm: [1000, 240, 230], note: "warehouse allows wing vans 10 PM to 2 AM only" },
];

const positive = (value: unknown) => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
};

/** Reads "98 × 22 × 56 cm" (longest side first, in cm). Anything unclear returns null and is ignored. */
export function parseDimensionsCm(value: unknown): [number, number, number] | null {
  const match = /^\s*(\d*\.?\d+)\s*(?:cm|mm|m|in)?\s*[x×*]\s*(\d*\.?\d+)\s*(?:cm|mm|m|in)?\s*[x×*]\s*(\d*\.?\d+)\s*(cm|mm|m|in|inch|inches)?\.?\s*$/i.exec(String(value ?? ""));
  if (!match) return null;
  const unit = (match[4] || "cm").toLowerCase();
  const factor = unit === "mm" ? 0.1 : unit === "m" ? 100 : unit.startsWith("in") ? 2.54 : 1;
  const sides = [match[1], match[2], match[3]].map((side) => Number(side) * factor).sort((a, b) => b - a);
  return sides[2] > 0 ? (sides as [number, number, number]) : null;
}

export type VehicleInput = {
  cbm: unknown;
  weightKg: unknown;
  verifiedCbm: unknown;
  verifiedWeightKg: unknown;
  grossDimensions?: unknown;
};

/** The smallest vehicle that takes the size, the weight and the box; null when nothing is measured. */
export function recommendVehicle(input: VehicleInput): { vehicle: string; reason: string } | null {
  const verifiedCbm = positive(input.verifiedCbm), verifiedKg = positive(input.verifiedWeightKg);
  const cbm = verifiedCbm ?? positive(input.cbm), kg = verifiedKg ?? positive(input.weightKg);
  if (cbm === null && kg === null) return null;

  const box = parseDimensionsCm(input.grossDimensions);
  const loadFits = (v: DeliveryVehicle) => (cbm ?? 0) <= v.maxCbm && (kg ?? 0) <= v.maxKg;
  const boxFits = (v: DeliveryVehicle) => !box || box.every((side, index) => side <= v.insideCm[index]);
  const byLoad = deliveryVehicles.find(loadFits);
  const chosen = deliveryVehicles.find((v) => loadFits(v) && boxFits(v));
  const biggest = deliveryVehicles[deliveryVehicles.length - 1];

  let vehicle = chosen?.name ?? "";
  if (!chosen) {
    const trips = Math.max(Math.ceil((cbm ?? 0) / biggest.maxCbm), Math.ceil((kg ?? 0) / biggest.maxKg));
    vehicle = boxFits(biggest) ? `${biggest.name}, ${trips} trips` : "Too long for Lalamove, ask a trucking company";
  }

  const measured = (cbm === null || verifiedCbm !== null) && (kg === null || verifiedKg !== null);
  const reason = [
    [cbm === null ? "" : `${cbm} CBM`, kg === null ? "" : `${kg} kg`].filter(Boolean).join(", "),
    measured ? "verified" : verifiedCbm !== null || verifiedKg !== null ? "partly verified" : "declared, may change once measured",
    cbm === null ? "CBM not entered yet" : kg === null ? "weight not entered yet" : "",
    box && byLoad !== chosen ? `box is ${box.map((side) => Number(side.toFixed(1))).join(" × ")} cm` : "",
    (chosen ?? (boxFits(biggest) ? biggest : null))?.note ?? "",
  ].filter(Boolean).join(" · ");
  return { vehicle, reason };
}
