// Fallback website estimate (Low Value / Ordinary air), same numbers as the admin
// seaQuote / airQuote in lib/admin/quotation-pricing.ts from 2026-12-04, ₱30 transfer fee inside.
const transferFee = 30;

export function getSeaEstimate(cbm, weight) {
  const smallPackage = cbm <= 0.01
    ? { packageName: "KD Mini", amount: 250 }
    : cbm <= 0.05
      ? { packageName: "KD Lite", amount: 750 }
      : cbm <= 0.125
        ? { packageName: "KD Plus", amount: 1499 }
        : null;
  const dense = weight / cbm > 425;

  if (smallPackage) {
    const weightCharge = weight * 23;
    return dense && weightCharge > smallPackage.amount
      ? { packageName: "KD Max", amount: weightCharge + transferFee }
      : { ...smallPackage, amount: smallPackage.amount + transferFee };
  }

  // 3 CBM and up: ₱8,999/CBM and ₱22/kg; just under 3 CBM is capped at the 3 CBM price.
  const listCharge = cbm * 9500, bulkCharge = Math.max(cbm, 3) * 8999, bulk = bulkCharge < listCharge;
  const volumeCharge = Math.max(bulk ? bulkCharge : listCharge, 1700);
  const weightCharge = dense ? weight * (bulk ? 22 : 23) : 0;

  return {
    packageName: weightCharge > volumeCharge ? "KD Max" : "KD Standard",
    amount: Math.max(volumeCharge, weightCharge) + transferFee,
  };
}

export function getAirEstimate(weight) {
  return { packageName: "Air Freight", amount: Math.ceil(weight) * 500 + transferFee };
}
