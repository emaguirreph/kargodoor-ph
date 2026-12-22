import { getCloudflareContext } from "@opennextjs/cloudflare";
import { authenticate, canMutateAdmin, type AdminEnv } from "./security";
import { esc, page } from "./ui";
import { compactListCss } from "./compact-list";
import { niHaoAirPerKgRates, niHaoAirPieceRates, niHaoSeaRates } from "./nihao-pricing";
import { airItems, airPerKgRates, airPieceRates, airVolumetricFactor, itemCategories, seaBulkMinimumCbm, seaBulkRates, seaRates } from "./quotation-pricing";

const money = (amount: number) => `₱${amount.toLocaleString("en-PH")}`;

type AirRates = { perKg: { ordinary: number; restricted: number; medicine: number }; perPiece: Partial<Record<(typeof airItems)[number], number>> };
function airRate(item: (typeof airItems)[number], { perKg, perPiece }: AirRates) {
  if (item in perPiece) return `${money(perPiece[item]!)} / piece`;
  if (item === "Ordinary Items") return `${money(perKg.ordinary)} / kg`;
  if (item === "Medicine and Food Supplements") return `${money(perKg.medicine)} / kg`;
  return `${money(perKg.restricted)} / kg`;
}

function airBasis(item: (typeof airItems)[number]) {
  return item in airPieceRates ? "Per piece" : "Higher of actual or volumetric weight, rounded up to a whole kg";
}

export const kargoDoorPackageTiers = [
  { tier: "KD Mini", range: "≤0.01 CBM", base: "₱250", rule: "If density >425, compare ₱250 with weight × category density rate. Higher wins." },
  { tier: "KD Lite", range: ">0.01–0.05 CBM", base: "₱750", rule: "If density >425, compare ₱750 with weight × category density rate. Higher wins." },
  { tier: "KD Plus", range: ">0.05–0.125 CBM", base: "₱1,499", rule: "If density >425, compare ₱1,499 with weight × category density rate. Higher wins." },
  { tier: "KD Standard", range: ">0.125 CBM", base: "Minimum ₱1,700", rule: "Base = MAX(₱1,700, CBM × category CBM rate). If density >425, compare base with density charge." },
  { tier: "KD Max", range: "Density charge wins", base: "Density-based charge", rule: "Applies only when density is >425 kg/CBM and the density charge is higher than the base charge." },
] as const;

function packageTierRows() {
  return kargoDoorPackageTiers.map(({ tier, range, base, rule }) =>
    "<tr><td>" + tier + "</td><td>" + esc(range) + "</td><td>" + base + "</td><td>" + esc(rule) + "</td></tr>",
  ).join("");
}

export async function ratesGuidePage(request: Request, envOverride?: AdminEnv): Promise<Response> {
  const env = envOverride ?? ((await getCloudflareContext()).env as unknown as AdminEnv);
  const user = await authenticate(request, env);
  const url = new URL(request.url);
  const query = (url.searchParams.get("q") ?? "").trim().toLocaleLowerCase();
  const selectedCategory = url.searchParams.get("category") ?? "";
  // One row per category, our rate beside Ni Hao's (Em, 2026-12-22). A search keeps only the matching items.
  const sea = (rate: { cbmRate: number; densityRate: number | null }) =>
    `<strong>${money(rate.cbmRate)} / CBM</strong><small>${rate.densityRate === null ? "Density exempt" : `${money(rate.densityRate)} / kg density`}</small>`;
  const rows = (Object.keys(seaRates) as (keyof typeof seaRates)[])
    .filter((category) => !selectedCategory || category === selectedCategory)
    .map((category) => {
      const all = Object.entries(itemCategories).filter(([, itemCategory]) => itemCategory === category).map(([item]) => item);
      return { category, items: !query || category.toLocaleLowerCase().includes(query) ? all : all.filter((item) => item.toLocaleLowerCase().includes(query)) };
    })
    .filter(({ items }) => items.length)
    .map(({ category, items }) => {
      const bulk = seaBulkRates[category];
      return `<tr><td><strong>${esc(category)}</strong></td><td>${items.map(esc).join(", ")}</td><td class="rate rate-kd">${sea(seaRates[category])}</td><td class="rate rate-kd">${bulk ? sea({ cbmRate: bulk, densityRate: Math.ceil(bulk / 425) }) : "—"}</td><td class="rate rate-nh">${sea(niHaoSeaRates[category])}</td></tr>`;
    })
    .join("") || `<tr><td colspan="5">No matching Sea Freight items.</td></tr>`;
  const categories = Object.keys(seaRates);

  const body = `${compactListCss}<style>.rates .rate{white-space:nowrap}.rates .rate small{display:block}.rates .rate-kd{color:#17643a}.rates .rate-nh{color:#a3261f}.rates h3{margin:12px 0 0;font-size:1.06rem}.rates .table td{line-height:1.4}.rates details>summary{cursor:pointer;font-weight:700;color:#0753ad;padding:4px 0}@media(max-width:760px){.rates-sea table{min-width:820px}}</style><div class="compact-list rates">
<section id="sea-freight"><h2>1. Sea Freight — Rates &amp; Package Tiers</h2><p class="muted">Internal reference only: the same rates the quotation page uses. They apply to quotations and shipments created from November 10, 2026; earlier ones keep the rates of their date. <a href="#air-freight">Go to Air Freight</a></p><form method="get" class="search"><label>Search items<input name="q" value="${esc(url.searchParams.get("q") ?? "")}" placeholder="Item or category"></label><label>Category<select name="category"><option value="">All categories</option>${categories.map(category => `<option value="${esc(category)}"${selectedCategory === category ? " selected" : ""}>${esc(category)}</option>`).join("")}</select></label><button>Filter</button><a href="/admin/rates-guide">Clear</a></form><div class="table rates-sea"><table><thead><tr><th>CATEGORY</th><th>ITEMS</th><th>KARGODOOR RATE</th><th>KARGODOOR ${seaBulkMinimumCbm}+ CBM</th><th>NI HAO COST</th></tr></thead><tbody>${rows}</tbody></table></div><h3>Package Tiers</h3><div class="table"><table><thead><tr><th>PACKAGE TIER</th><th>CBM / DENSITY</th><th>BASE RATE</th><th>CALCULATION RULE</th></tr></thead><tbody>${packageTierRows()}</tbody></table></div><p class="notice">Mobile / Computers / Tablets follow the same density rule, then add ₱250 per unit.</p></section>
<section><details><summary>2. Sea Freight — Calculation Cheat Sheet</summary><div class="table"><thead><tr><th>STEP</th><th>CALCULATION</th><th>RULE</th></tr></thead><tbody><tr><td>1. Calculate CBM</td><td>L × W × H ÷ 1,000,000</td><td>Dimensions in centimeters</td></tr><tr><td>2. Calculate Density</td><td>Weight (kg) ÷ CBM</td><td>Determines density classification</td></tr><tr><td>3. Determine Package Tier</td><td>Based on total CBM</td><td>Mini / Lite / Plus / Standard</td></tr><tr><td>4. Determine Category Rate</td><td>Based on item</td><td>Category-specific CBM and density rates</td></tr><tr><td>5. Check Density Pricing</td><td>Density &gt;425 kg/CBM</td><td>Only then calculate weight × category density rate</td></tr><tr><td>6. Density Charge</td><td>Weight × density rate</td><td>Uses the category density rate</td></tr><tr><td>7. Check KD Max</td><td>Density Charge &gt; Base Charge</td><td>Applies only when density is &gt;425 kg/CBM</td></tr><tr><td>8. Final Rate</td><td>MAX(Base Charge, Density Charge)</td><td>When density is &gt;425, higher charge wins; otherwise use Base Charge.</td></tr><tr><td>9. Add transfer fee</td><td>Final Rate + ₱30</td><td>Every Sea and Air quote and shipment. The customer sees one shipping fee; inside the admin the ₱30 is the transfer fee.</td></tr></tbody></table></div><p><strong>KD Standard Base = MAX(₱1,700, CBM × Category CBM Rate)</strong></p><p><strong>If density &gt;425: Final = MAX(Base Charge, Weight × Category Density Rate)</strong></p><h3>Mobile / Computers / Tablets special Sea rule</h3><p><strong>Base = MAX(₱1,700, CBM × ${money(seaRates["MOBILE / COMPUTERS / TABLETS"].cbmRate)})</strong><br><strong>Final = Base + (Units × ₱250)</strong><br>If density &gt;425 and the density charge is higher, it replaces the Base (KD Max).</p></details></section>
<section id="air-freight"><h2>3. Air Freight — Rates</h2><div class="table"><table><thead><tr><th>ITEM / CATEGORY</th><th>KARGODOOR RATE</th><th>NI HAO COST</th><th>CHARGING BASIS</th></tr></thead><tbody>${airItems.map(item => `<tr><td>${esc(item)}</td><td class="rate rate-kd"><strong>${airRate(item, { perKg: airPerKgRates, perPiece: airPieceRates })}</strong></td><td class="rate rate-nh"><strong>${airRate(item, { perKg: niHaoAirPerKgRates, perPiece: niHaoAirPieceRates })}</strong></td><td>${airBasis(item)}</td></tr>`).join("")}</tbody></table></div></section>
<section><details><summary>4. Air Freight — Calculation Cheat Sheet</summary><div class="table"><table><thead><tr><th>STEP</th><th>CALCULATION</th><th>RULE</th></tr></thead><tbody><tr><td>1. Actual Weight</td><td>Actual cargo weight in kg</td><td>Record actual weight</td></tr><tr><td>2. Volumetric Weight</td><td>CBM × ${airVolumetricFactor} kg</td><td>Calculate volume-based weight</td></tr><tr><td>3. Compare</td><td>Actual vs Volumetric</td><td>Higher wins</td></tr><tr><td>4. Billable Weight</td><td>CEILING(MAX(Actual Weight, CBM × ${airVolumetricFactor}))</td><td>Round the higher weight up to the next whole kg.</td></tr><tr><td>5. Determine Air Rate</td><td>Applicable per-kg rate</td><td>Based on cargo type</td></tr><tr><td>6. Air Freight Charge</td><td>Billable Weight × Air Rate</td><td>Estimated Air freight</td></tr></tbody></table></div><p><strong>Mobile Phones = Pieces × ${money(airPieceRates["Mobile Phones"]!)}</strong><br><strong>Tablets = Pieces × ${money(airPieceRates.Tablets!)}</strong><br><strong>Laptop Computers = Pieces × ${money(airPieceRates["Laptop Computers"]!)}</strong></p></details></section></div>`;

  return page("Rates & Pricing Guide", body.replace('<div class="table"><thead>', '<div class="table"><table><thead>'), user.name, 200, {}, canMutateAdmin(user));
}
