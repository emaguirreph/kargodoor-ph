import { getCloudflareContext } from "@opennextjs/cloudflare";
import { airPerKgRates, airPieceRates, airVolumetricFactor, seaBulkMinimumCbm, seaBulkRates, seaRates } from "./quotation-pricing";
import { niHaoAirPerKgRates, niHaoAirPieceRates, niHaoDensityThreshold, niHaoPackagePricing, niHaoSeaRates } from "./nihao-pricing";
import { authenticate, canMutateAdmin, type AdminEnv } from "./security";
import { kargoDoorPackageTiers } from "./rates-guide";
import { esc, page } from "./ui";
import { compactListCss } from "./compact-list";

const money = (amount: number) => `₱${amount.toLocaleString("en-PH")}`;
const seaRate = (category: keyof typeof seaRates) => `${money(seaRates[category].cbmRate)} / CBM${seaRates[category].densityRate === null ? " · Density exempt" : ` · ${money(seaRates[category].densityRate)} / kg density`}${seaBulkRates[category] ? `<br><small>${seaBulkMinimumCbm}+ CBM: ${money(seaBulkRates[category]!)} / CBM · ${money(Math.ceil(seaBulkRates[category]! / 425))} / kg density</small>` : ""}`;
export const niHaoSeaCategories = [
  ["LOW VALUE GOODS", "Bags, plastic toys (non-copy), beddings, clothes, household wares, face masks, packaging materials, plastic products, shoes/slippers, textile & leather, tissue paper", "LOW VALUE GOODS"],
  ["VOLUME GOODS", "Construction materials, daily necessities, eyeglasses, office & school supplies, pet supplies/grooming, umbrellas", "VOLUME GOODS"],
  ["COMMODITIES", "Acrylic, bikes/accessories, cables/chargers, car/motor accessories, cosmetics, electrical appliances, e-bikes/accessories, food ingredients, packaged non-alcoholic food, furniture, games/toys, hardware, home appliances except TV, keyboard/mouse/earphones, LED lights, lighting/fixtures, medical supplies/tools, sanitary wares, solar panels, speakers, sports equipment", "COMMODITIES"],
  ["HIGH VALUE", "Medicines/health supplements, mobile/computer parts & accessories, machines, motorized/electric tools & equipment, novelty items, TV, USB, watches", "HIGH VALUE"],
  ["SENSITIVE - BATTERIES", "Batteries", "SENSITIVE - BATTERIES"],
  ["SENSITIVE - CHEMICALS", "Chemicals", "SENSITIVE - CHEMICALS"],
  ["MOBILE / COMPUTERS / TABLETS", "Mobile phones, computers, tablets", "MOBILE / COMPUTERS / TABLETS"],
] as const;
export const niHaoPackageRates = [
  ["Mini", "Up to 0.01 CBM", "₱200 / package"],
  ["Lite", ">0.01 – 0.05 CBM", "₱600 / package"],
  ["Plus", ">0.05 – 0.125 CBM", "₱10,000 / CBM"],
  ["Standard", "0.126 CBM and above", "Category CBM rate"],
] as const;
export { niHaoPackagePricing };
export const niHaoAirRates = [
  ["Ordinary Items", `${money(niHaoAirPerKgRates.ordinary)} / kg`, `${money(airPerKgRates.ordinary)} / kg`],
  ["Liquid, Powder, Food, Computer Parts, Electronics", `${money(niHaoAirPerKgRates.restricted)} / kg`, `${money(airPerKgRates.restricted)} / kg`],
  ["Medicine and Food Supplements", `${money(niHaoAirPerKgRates.medicine)} / kg`, `${money(airPerKgRates.medicine)} / kg`],
  ["Mobile Phones", `${money(niHaoAirPieceRates["Mobile Phones"]!)} / piece`, `${money(airPieceRates["Mobile Phones"]!)} / piece`],
  ["Tablets", `${money(niHaoAirPieceRates.Tablets!)} / piece`, `${money(airPieceRates.Tablets!)} / piece`],
  ["Laptop Computers", `${money(niHaoAirPieceRates["Laptop Computers"]!)} / piece`, `${money(airPieceRates["Laptop Computers"]!)} / piece`],
] as const;

export async function niHaoRatesPage(request: Request, envOverride?: AdminEnv): Promise<Response> {
  const env = envOverride ?? ((await getCloudflareContext()).env as unknown as AdminEnv);
  const user = await authenticate(request, env);
  const seaRows = niHaoSeaCategories.map(([category, items, kargoCategory]) => {
    const niHaoRate = niHaoSeaRates[category];
    const note = category === "HIGH VALUE" ? "<br><small>Mobile / computer parts &amp; accessories use KargoDoorPH MOBILE / COMPUTERS / TABLETS: " + seaRate("MOBILE / COMPUTERS / TABLETS") + ".</small>" : "";
    return `<tr><td>${category}</td><td>${items}</td><td>${money(niHaoRate.cbmRate)} / CBM${niHaoRate.densityRate === null ? " · Density exempt" : ` · ${money(niHaoRate.densityRate)} / kg density`}</td><td>${seaRate(kargoCategory)}${note}</td></tr>`;
  }).join("");
  const packageRows = niHaoPackageRates.map(([tier, range, niHaoRate], index) => {
    const kargo = kargoDoorPackageTiers[index];
    const niHaoDensityRule = `If density is &gt;${niHaoDensityThreshold} kg/CBM, compare the ${tier === "Plus" || tier === "Standard" ? "CBM charge" : "package charge"} with weight × Ni Hao category density rate. Higher wins.`;
    return `<tr><td>${tier}</td><td>${range}</td><td><strong>${niHaoRate}</strong><br><small>${niHaoDensityRule}</small></td><td><strong>${kargo.tier}: ${kargo.base}</strong><br><small>${esc(kargo.range)} · ${esc(kargo.rule)}</small></td></tr>`;
  }).join("");
  const airRows = niHaoAirRates.map(([item, niHaoRate, kargoRate]) => `<tr><td>${item}</td><td>${niHaoRate}</td><td>${kargoRate}</td></tr>`).join("");
  const body = `${compactListCss}<div class="compact-list"><style>.nihao-comparison table{table-layout:fixed;min-width:760px}.nihao-comparison th,.nihao-comparison td{word-break:normal;overflow-wrap:anywhere}.nihao-category col:nth-child(1){width:14%}.nihao-category col:nth-child(2){width:42%}.nihao-category col:nth-child(3),.nihao-category col:nth-child(4){width:22%}.nihao-package col:nth-child(1){width:16%}.nihao-package col:nth-child(2){width:22%}.nihao-package col:nth-child(3){width:20%}.nihao-package col:nth-child(4){width:42%}.nihao-air col:nth-child(1){width:50%}.nihao-air col:nth-child(2),.nihao-air col:nth-child(3){width:25%}.nihao-air th:nth-child(3),.nihao-air td:nth-child(3){white-space:nowrap}</style><section><p class="actions"><a class="button" href="/admin/rates-guide">Return to Rates &amp; Pricing Guide</a></p><p class="muted">Supplier / Backend Costs vs KargoDoorPH Customer Rates</p><p class="notice"><strong>INTERNAL REFERENCE</strong><br>Ni Hao rates are our supplier/backend costs. KargoDoorPH rates are our customer selling rates. Figures may differ.</p></section>
<section><h2>1. Sea Freight — Category Rates</h2><p class="muted">Updated December 4, 2026: High Value, Batteries, Chemicals and Mobile / Computers / Tablets lowered, and a 3+ CBM rate for Low Value, Volume and Commodities. Quotations and shipments keep the rates of the date they were created.</p><div class="table nihao-comparison"><table class="nihao-category"><colgroup><col><col><col><col></colgroup><thead><tr><th>CATEGORY</th><th>ITEM / PRICING RULE</th><th>NI HAO RATE</th><th>KARGODOORPH RATE</th></tr></thead><tbody>${seaRows}</tbody></table></div></section>
<section><h2>2. Sea Freight — Package / Size Rates</h2><div class="table nihao-comparison"><table class="nihao-package"><colgroup><col><col><col><col></colgroup><thead><tr><th>PACKAGE TIER</th><th>CBM RANGE</th><th>NI HAO RATE</th><th>KARGODOORPH RATE</th></tr></thead><tbody>${packageRows}</tbody></table></div><p class="notice">Ni Hao: when density is &gt;${niHaoDensityThreshold} kg/CBM, use the higher of the applicable package/CBM charge and weight × the Ni Hao category density rate. KargoDoorPH customer density pricing remains a separate &gt;425 kg/CBM rule.</p></section>
<section><h2>3. Air Cargo Rates — Ni Hao Updated August 2026</h2><div class="table nihao-comparison"><table class="nihao-air"><colgroup><col><col><col></colgroup><thead><tr><th>ITEM</th><th>NI HAO RATE</th><th>KARGODOORPH RATE</th></tr></thead><tbody>${airRows}</tbody></table></div><h3>Ni Hao reference rules</h3><ul><li>Billable weight = whichever is higher between actual and volumetric weight.</li><li>Volumetric weight = Total CBM × ${airVolumetricFactor} kg.</li><li>Items should not exceed 250 × 150 × 150 cm in dimension.</li></ul></section></div>`;
  return page("Ni Hao Rates", body, user.name, 200, {}, canMutateAdmin(user));
}
