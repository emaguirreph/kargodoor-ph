import type { D1Database } from "@cloudflare/workers-types";
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { randomUUID, scryptSync } from "node:crypto";
import { quotationsPage } from "../../lib/admin/quotations";
import { quotationNextStep } from "../../lib/admin/quotation-view";
import { kargoDoorPackageTiers, ratesGuidePage } from "../../lib/admin/rates-guide";
import { niHaoRatesPage } from "../../lib/admin/nihao-rates";
import { csrfToken, type AdminEnv } from "../../lib/admin/security";

const email = "quotation-admin@example.test";
const password = "quotation-test-password";
const salt = "quotation-test-salt";
const hash = scryptSync(password, salt, 64).toString("hex");

function quotationDatabase() {
  const sql = new DatabaseSync(":memory:");
  sql.exec("PRAGMA foreign_keys=ON");
  sql.exec(readFileSync("migrations/admin/0001_phase1.sql", "utf8"));
  sql.exec(readFileSync("migrations/admin/0002_freight_cost.sql", "utf8"));
  sql.exec(readFileSync("migrations/admin/0003_invoices_payments.sql", "utf8"));
  sql.exec(readFileSync("migrations/admin/0004_public_tracking.sql", "utf8"));
  sql.exec(readFileSync("migrations/admin/0005_expenses.sql", "utf8"));
  sql.exec(readFileSync("migrations/admin/0006_admin_viewer_role.sql", "utf8"));
  sql.exec(readFileSync("migrations/admin/0007_staff_follow_up.sql", "utf8"));
  sql.exec(readFileSync("migrations/admin/0008_customer_accounts.sql", "utf8"));
  sql.exec(readFileSync("migrations/admin/0009_customer_account_password_state.sql", "utf8"));
  sql.exec(readFileSync("migrations/admin/0010_quotations.sql", "utf8"));
  sql.exec(readFileSync("migrations/admin/0011_finance_cash_entries.sql", "utf8"));
  sql.exec(readFileSync("migrations/admin/0012_staff_quotation_expense_access.sql", "utf8"));
  sql.exec(readFileSync("migrations/admin/0013_promote_managers_to_admin.sql", "utf8"));
  sql.exec(readFileSync("migrations/admin/0014_approved_quotation_shipments.sql", "utf8"));
  sql.exec(readFileSync("migrations/admin/0015_owner_quotation_delete.sql", "utf8"));
  sql.exec(readFileSync("migrations/admin/0016_cargo_intake_workflow.sql", "utf8"));
  sql.exec(readFileSync("migrations/admin/0017_message_library.sql", "utf8"));
  sql.exec(readFileSync("migrations/admin/0018_record_lifecycle_states.sql", "utf8"));
  sql.exec(readFileSync("migrations/admin/0019_archive_shipments_quotations_invoices.sql", "utf8"));
  sql.exec(readFileSync("migrations/admin/0020_leads.sql", "utf8"));
  sql.exec(readFileSync("migrations/admin/0021_lead_contact_and_lifecycle.sql", "utf8"));
  sql.exec(readFileSync("migrations/admin/0022_full_container_quotations.sql", "utf8"));
  sql.exec(readFileSync("migrations/admin/0023_fcl_shipments.sql", "utf8"));
  sql.exec(readFileSync("migrations/admin/0025_sea_freight_tracking_statuses.sql", "utf8"));
  sql.exec(readFileSync("migrations/admin/0029_nihao_cost_source.sql", "utf8"));
  sql.exec(readFileSync("migrations/admin/0049_discount_additional_fee.sql", "utf8"));

  const user = randomUUID();
  sql.prepare("INSERT INTO admin_users VALUES (?,?,?,?,?,?)").run(
    user,
    "Quotation Admin",
    email,
    "owner",
    "2026-01-01",
    "2026-01-01",
  );

  function prepare(query: string) {
    let args: unknown[] = [];
    return {
      bind(...values: unknown[]) {
        args = values;
        return this;
      },
      async first() {
        return sql.prepare(query).get(...(args as never[])) ?? null;
      },
      async all() {
        return { results: sql.prepare(query).all(...(args as never[])) };
      },
      async run() {
        return { meta: sql.prepare(query).run(...(args as never[])) };
      },
    };
  }

  const db = {
    prepare,
    async batch(statements: ReturnType<typeof prepare>[]) {
      sql.exec("BEGIN");
      try {
        const out = [];
        for (const statement of statements) out.push(await statement.run());
        sql.exec("COMMIT");
        return out;
      } catch (error) {
        sql.exec("ROLLBACK");
        throw error;
      }
    },
  } as unknown as D1Database;

  const env: AdminEnv = {
    ADMIN_DB: db,
    ADMIN_ORIGIN: "http://localhost:3000",
    ADMIN_LOCAL_DEV: "true",
    LOCAL_ADMIN_EMAIL: email,
    LOCAL_ADMIN_HASH: `${salt}:${hash}`,
    ADMIN_CSRF_SECRET: "quotation-renderer-test-secret-1234567890",
  };

  return { sql, env, user };
}

function authHeaders() {
  return {
    authorization: `Basic ${Buffer.from(`${email}:${password}`).toString("base64")}`,
  };
}

const requiredSeaOutputs = [
  "Category",
  "Package Tier",
  "Actual Density (kg/CBM)",
  "CBM Price",
  "Density Rate / kg",
  "Fixed / Base Charge",
  "Density-Based Charge",
  "Density Rule Applies?",
  "Pricing Method",
  "Total Unit Amount",
];

function assertCargoDetailsMarkup(html: string, includeSeaOutputs = true, edit = false) {
  assert.ok(html.includes(edit ? "2. Cargo<" : "2. CARGO DETAILS"), "Cargo Details section must be rendered");
  assert.ok(!html.includes("CARGO PACKAGING"), "Cargo Packaging subsection must not be rendered");
  assert.ok(!html.includes("SHIPPING MEASUREMENT"), "Shipping Measurement subsection must not be rendered");
  assert.ok(html.includes("Item / Commodity"), "Item / Commodity must be rendered");
  assert.ok(html.includes("Supplier / Origin Location"), "Supplier / Origin Location must be rendered");
  assert.ok(html.includes("KargoDoor Warehouse"), "KargoDoor Warehouse must be rendered");
  assert.ok(html.includes("Freight Type"), "Freight Type must be rendered");
  assert.ok(html.includes("Declared CBM"), "Declared CBM must be rendered");
  assert.ok(html.includes("Actual Weight") || html.includes("Declared Weight"), "Weight input must be rendered");
  assert.ok(
    html.includes("Applicable to Mobile Phones / Computers / Tablets."),
    "Units helper text must be rendered",
  );

  for (const name of [
    "item",
    "origin",
    "origin_warehouse",
    "freight_type",
    "length",
    "width",
    "height",
    "measurement_unit",
    "weight",
    "units",
  ]) {
    assert.match(html, new RegExp(`name="${name}"`), `Cargo Details input ${name} should be present`);
  }

  for (const warehouse of ["Guangzhou", "Yiwu", "Shishi", "Tongda Air Cargo", "Hong Kong", "Taiwan"]) {
    assert.ok(html.includes(`>${warehouse}</option>`), `Missing warehouse option: ${warehouse}`);
  }

  assert.match(html, /data-category-output[^>]*readonly/, "Category must be read-only");
  assert.match(html, /name="cbm"[^>]*data-cbm-output/, "Declared CBM must be editable");
  assert.ok(html.includes("Editable — use the supplier's declared package CBM."));
  assert.ok(html.includes(edit ? "CBM calculator" : "CBM CONVERTER"));
  assert.ok(html.includes(edit ? "It does not change the Declared CBM." : "Calculator only — L × W × H × Calculator Quantity."));
  assert.ok(html.includes("Quantity of Packages"));
  assert.match(html, /name="calculator_quantity"[^>]*data-converter-quantity/, "Calculator Quantity must be separate from quotation quantity");
  assert.ok(html.includes(edit ? "Total CBM" : "Total Converted CBM"));
  assert.equal((html.match(/data-cbm-converter/g) ?? []).length, 1, "Converter must render once");
  for (const name of ["length", "width", "height", "measurement_unit"]) {
    assert.equal((html.match(new RegExp(`name="${name}"`, "g")) ?? []).length, 1, `${name} must render once`);
  }
  const weightLabel = html.includes("Declared Weight (kg)") ? "Declared Weight (kg)" : "Actual Weight (kg)";
  // Edit quotation follows the order of Edit shipment (Em, 2026-12-22).
  const order = edit ? ["Freight Type", "KargoDoor Warehouse", "Customer cargo description", "Item / Commodity", "Category<", weightLabel, "Declared CBM<", "Supplier / Origin Location"] : ["Item / Commodity", "Category", "Supplier / Origin Location", "KargoDoor Warehouse", "Declared CBM", "Freight Type", weightLabel];
  for (let index = 1; index < order.length; index++) assert.ok(html.indexOf(order[index - 1]) < html.indexOf(order[index]), `${order[index - 1]} must precede ${order[index]}`);

  for (const name of ["quantity", "unit_type", "category"]) {
    assert.doesNotMatch(
      html,
      new RegExp(`name="${name}"`),
      `Prohibited editable field ${name} must not be rendered`,
    );
  }

  assert.match(html, /name="package_quantity"[^>]*required/, "Package quantity must be required");

  if (includeSeaOutputs) {
    for (const label of requiredSeaOutputs) {
      assert.ok(html.includes(label), `Missing Sea read-only output: ${label}`);
    }
  }

  assert.ok(
    html.includes(`<script src="/admin-quotation-cargo.js" defer></script>`),
    "Cargo Details external script must be loaded",
  );
}

test("Sea Freight Create renderer uses the new Cargo Details structure", async () => {
  const { env } = quotationDatabase();
  const response = await quotationsPage(
    new Request("http://localhost:3000/admin/quotations?new=1", {
      headers: authHeaders(),
    }),
    env,
  );

  assert.equal(response.status, 200);
  const html = await response.text();

  assert.ok(html.includes("Create quotation"));
  assertCargoDetailsMarkup(html);
});

test("cargo category auto-population accepts item input and selection changes", () => {
  const script = readFileSync("public/admin-quotation-cargo.js", "utf8");

  assert.match(script, /querySelector\('\[name="item"\]'\)/);
  assert.match(script, /item\?\.addEventListener\("input", calculate\)/);
  assert.match(script, /item\?\.addEventListener\("change", calculate\)/);
  assert.match(script, /category\.value = seaCategories\[item\.value\] \|\| ""/);
  assert.match(script, /unitsField\.hidden = !itemUsesUnits/);
  assert.match(script, /seaPricing\.hidden = freight\.value !== "Sea Freight"/);
  assert.match(script, /airPricing\.hidden = freight\.value !== "Air Freight"/);
});

test("CBM converter calculates without changing the pricing CBM", () => {
  const script = readFileSync("public/admin-quotation-cargo.js", "utf8");
  assert.match(script, /const divisor = unit === "mm" \? 1e9 : unit === "cm" \? 1e6 : 1/);
  assert.match(script, /const totalCbm = singleCbm \* values\[3\]/);
  assert.match(script, /const converter = form\?\.querySelector\("\[data-cbm-converter\]"\)/, "Calculator must still be found after it moves under Freight Type");
  assert.match(script, /data-quotation-quantity/, "Quotation quantity must remain separate from calculator quantity");
  assert.match(script, /Calculator Quantity \(\$\{calculatorCount\}\) differs/, "Quantity mismatch must be clearly warned");
  assert.doesNotMatch(script, /data-use-converted-cbm/);
  assert.doesNotMatch(script, /cbm\.value = formatCbm\(convertedTotal\)/);
  assert.doesNotMatch(script.match(/const calculate = \(\) => \{[\s\S]*?\n    \};/)![0], /updateCbm\(\)/);
});

test("rates guide renders authoritative pricing, navigation, and item filtering", async () => {
  const { env } = quotationDatabase();
  const response = await ratesGuidePage(
    new Request("http://localhost:3000/admin/rates-guide?q=computer&category=MOBILE+%2F+COMPUTERS+%2F+TABLETS", {
      headers: authHeaders(),
    }),
    env,
  );

  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /href="\/admin\/rates-guide"[^>]*>Rates &amp; Pricing/);
  assert.match(html, /Mobile \/ computer parts &amp; accessories/);
  assert.match(html, /₱12,500 \/ CBM/);
  assert.match(html, /₱950 \/ piece/);
  assert.match(html, /₱1,200 \/ piece/);
  assert.match(html, /₱2,800 \/ piece/);
  assert.match(html, /MAX\(Actual Weight, CBM × 167\)/);
  assert.match(html, /Round the higher weight up to the next whole kg\./);
  assert.match(html, /KD Standard<\/td><td>&gt;0\.125 CBM/);
  assert.match(html, /KD Max<\/td><td>Density charge wins<\/td><td>Density-based charge<\/td><td>Applies only when density is &gt;425 kg\/CBM and the density charge is higher than the base charge\./);
  assert.match(html, /Check Density Pricing<\/td><td>Density &gt;425 kg\/CBM/);
  assert.doesNotMatch(html, /≥425/);
  assert.doesNotMatch(html, /Medicines \/ health supplements/);
});

test("Ni Hao rates page compares supplier costs with reused KargoDoorPH rates and is read-only", async () => {
  const { env } = quotationDatabase();
  const response = await niHaoRatesPage(
    new Request("http://localhost:3000/admin/nihao-rates", { headers: authHeaders() }),
    env,
  );

  assert.equal(response.status, 200);
  const html = await response.text();
  for (const value of ["INTERNAL REFERENCE", "₱8,000 / CBM", "₱8,500 / CBM", "₱9,500 / CBM", "₱1,000 / piece", "₱12,500 / CBM", "₱22 / kg density", "₱30 / kg density", "Updated December 4, 2026", "₱8,999 / CBM · ₱22 / kg density", "₱950 / piece", "Return to Rates &amp; Pricing Guide", "Ni Hao reference rules"]) assert.ok(html.includes(value), value);
  assert.match(html, /nihao-category[^]*width:14%[^]*width:42%[^]*width:22%/);
  assert.match(html, /nihao-comparison th,.nihao-comparison td\{word-break:normal;overflow-wrap:anywhere\}/);
  assert.match(html, /href="\/admin\/rates-guide">Rates &amp; Pricing<\/a>[\s\S]*href="\/admin\/nihao-rates">Ni Hao Rates<\/a>/);
  for (const tier of kargoDoorPackageTiers.slice(0, 4)) {
    assert.ok(html.includes(tier.base), tier.base);
    assert.ok(html.includes(tier.rule.replaceAll(">", "&gt;")), tier.rule);
  }
  assert.match(html, /<strong>₱200 \/ package<\/strong><br><small>If density is &gt;500 kg\/CBM, compare the package charge with weight × Ni Hao category density rate\. Higher wins\.<\/small>/);
  assert.match(html, /<strong>KD Mini: ₱250<\/strong><br><small>≤0\.01 CBM/);
  assert.match(html, /Ni Hao: when density is &gt;500 kg\/CBM, use the higher of the applicable package\/CBM charge and weight × the Ni Hao category density rate\./);
  const source = readFileSync("lib/admin/nihao-rates.ts", "utf8");
  assert.doesNotMatch(source, /KD Mini: ₱250|MOBILE \/ COMPUTERS \/ TABLETS: ₱12,999/);
  assert.ok(!html.includes("<form"), "comparison page has no mutation controls");
});

test("Sea Freight Solar Panels persists exact pricing and Edit renderer stays clean", async (t) => {
  // Saved on 2026-11-09 (Manila), so it is priced on the sea rates before 2026-11-10.
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-11-09T08:00:00.000Z") });
  const { sql, env, user } = quotationDatabase();

  const form = new URLSearchParams({
    csrf: csrfToken(env, user, "/admin/quotations"),
    action: "save",
    freight_type: "Sea Freight",
    status: "Draft",
    quotation_date: "2026-09-11",
    customer_name: "Solar Test Customer",
    item: "Solar panels",
    length: "1",
    width: "1",
    height: "1",
    measurement_unit: "m",
    cbm: "8.39",
    weight: "3400",
    units: "0",
    nihao_cost: "1234.56",
  });

  const save = await quotationsPage(
    new Request("http://localhost:3000/admin/quotations", {
      method: "POST",
      headers: {
        ...authHeaders(),
        "content-type": "application/x-www-form-urlencoded",
      },
      body: form,
    }),
    env,
  );

  assert.equal(save.status, 303);

  const row = sql
    .prepare(
      "SELECT id, cargo_snapshot, pricing_snapshot, calculated_amount, final_amount, backend_cost FROM quotations LIMIT 1",
    )
    .get() as {
      id: string;
      cargo_snapshot: string;
      pricing_snapshot: string;
      calculated_amount: number;
      final_amount: number;
      backend_cost: number;
    };

  assert.ok(row);
  const cargo = JSON.parse(row.cargo_snapshot);
  const pricing = JSON.parse(row.pricing_snapshot);

  assert.equal(cargo.item, "Solar panels");
  assert.equal(cargo.category, "COMMODITIES");
  assert.equal(cargo.cbm, 8.39);
  assert.equal(cargo.weight, 3400);
  assert.equal(cargo.units, 0);

  assert.equal(pricing.packageTier, "KD Standard");
  assert.ok(Math.abs(pricing.density - 405.24433849821216) < 0.000001);
  assert.equal(pricing.base, 79705);
  assert.equal(pricing.densityCharge, 74800);
  assert.equal(pricing.densityApplies, false);
  assert.equal(pricing.pricingMethod, "CBM-Based");
  assert.equal(pricing.final, 79735);
  assert.equal(row.backend_cost, 123456);

  const rehydratedEdit = await quotationsPage(
    new Request(`http://localhost:3000/admin/quotations?edit=${row.id}`, { headers: authHeaders() }),
    env,
  );
  const editHtml = await rehydratedEdit.text();
  assert.equal(rehydratedEdit.status, 200);
  assert.match(editHtml, /data-existing-nihao-cost value="1234\.56"/);
  assert.match(readFileSync("public/admin-quotation-cargo.js", "utf8"), /name="nihao_cost"[^>]*value="\$\{saved\}"/);

  assert.equal(row.calculated_amount, 7_973_500);
  assert.equal(row.final_amount, 7_973_500);

  const edit = await quotationsPage(
    new Request(`http://localhost:3000/admin/quotations?edit=${row.id}`, {
      headers: authHeaders(),
    }),
    env,
  );

  assert.equal(edit.status, 200);
  const html = await edit.text();

  assert.ok(html.includes("Edit quotation"));
  assertCargoDetailsMarkup(html, true, true);
  assert.ok(html.includes('name="override_amount"'));
  assert.ok(html.includes('name="override_reason"'));

  const updateForm = new URLSearchParams({
    csrf: csrfToken(env, user, "/admin/quotations"),
    action: "update",
    quotation_id: row.id,
    freight_type: "Sea Freight",
    status: "Draft",
    quotation_date: "2026-09-11",
    customer_name: "Solar Test Customer",
    item: "Solar panels",
    length: "1",
    width: "1",
    height: "1",
    measurement_unit: "m",
    cbm: "8.4",
    weight: "3400",
    units: "0",
    override_amount: "81000.00",
    override_reason: "Approved customer adjustment",
  });

  const update = await quotationsPage(
    new Request("http://localhost:3000/admin/quotations", {
      method: "POST",
      headers: {
        ...authHeaders(),
        "content-type": "application/x-www-form-urlencoded",
      },
      body: updateForm,
    }),
    env,
  );

  assert.equal(update.status, 303);

  const updated = sql
    .prepare(
      "SELECT cargo_snapshot, pricing_snapshot, calculated_amount, override_amount, override_reason, final_amount FROM quotations WHERE id=?",
    )
    .get(row.id) as {
      cargo_snapshot: string;
      pricing_snapshot: string;
      calculated_amount: number;
      override_amount: number | null;
      override_reason: string | null;
      final_amount: number;
    };

  const updatedCargo = JSON.parse(updated.cargo_snapshot);
  const updatedPricing = JSON.parse(updated.pricing_snapshot);

  assert.equal(updatedCargo.cbm, "8.4");
  assert.equal(updatedCargo.weight, "3400");
  assert.equal(updatedCargo.units, "0");
  assert.equal(updatedCargo.category, "COMMODITIES");

  assert.equal(updatedPricing.packageTier, "KD Standard");
  assert.ok(Math.abs(updatedPricing.density - 404.76190476190476) < 0.000001);
  assert.equal(updatedPricing.base, 79800);
  assert.equal(updatedPricing.densityCharge, 74800);
  assert.equal(updatedPricing.densityApplies, false);
  assert.equal(updatedPricing.pricingMethod, "CBM-Based");
  assert.equal(updatedPricing.final, 79830);

  assert.equal(updated.calculated_amount, 7_983_000);
  assert.equal(updated.override_amount, 8_100_000);
  assert.equal(updated.override_reason, "Approved customer adjustment");
  assert.equal(updated.final_amount, 8_100_000);
});

test("Air Freight Create renderer uses the new Cargo Details structure", async () => {
  const { env } = quotationDatabase();
  const response = await quotationsPage(
    new Request(
      "http://localhost:3000/admin/quotations?new=1&freight=Air%20Freight",
      { headers: authHeaders() },
    ),
    env,
  );

  assert.equal(response.status, 200);
  const html = await response.text();

  assertCargoDetailsMarkup(html, false);
  assert.ok(html.includes('data-sea-pricing'), "Sea panel must be available after a freight switch");
  assert.ok(html.includes('data-air-pricing'), "Air panel must be available after a freight switch");
});

test("quotation detail uses the shipment page layout and tolerates legacy optional cargo fields", async () => {
  const { sql, env, user } = quotationDatabase();
  const id = randomUUID();
  sql.prepare(`INSERT INTO quotations (
    id, quotation_number, customer_id, status, freight_type, quotation_date,
    valid_until, prepared_by, customer_snapshot, cargo_snapshot, pricing_snapshot,
    calculated_amount, override_amount, override_reason, final_amount, backend_cost,
    additional_cost, delivery_cost, notes, prepared_by_admin_user_id, created_at, updated_at
  ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    id, "KD-Q-LEGACY", null, "Sent", "Sea Freight", "2024-02-03", null, "Admin",
    JSON.stringify({ name: "Legacy Customer" }), JSON.stringify({ item: "Bags", weight: 12 }),
    JSON.stringify({}), 120000, null, null, 120000, null, null, null, null, null,
    "2024-02-03T00:00:00.000Z", "2024-02-03T00:00:00.000Z",
  );

  const response = await quotationsPage(
    new Request(`http://localhost:3000/admin/quotations?id=${id}`, { headers: authHeaders() }),
    env,
  );
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /<b>Next step:<\/b> Ask Ni Hao for the price/);
  assert.match(html, /Quotation and cargo/);
  assert.match(html, /<h2>Money<\/h2>/);
  assert.match(html, /Enter Ni Hao cost to calculate/);
  assert.match(html, /Account # —/);
  assert.match(html, /<title>KD-Q-LEGACY/);
  assert.match(html, /class="admin-subtabs"/);
  assert.match(html, /Legacy Customer/);
  assert.match(html, /Quotation Sent/);
  assert.match(html, /📌 SUPPLIER INSTRUCTIONS/);
  assert.match(html, /will NOT be accepted/);
  assert.match(html, /中文说明（请转发供应商）/);
  assert.doesNotMatch(html, /Dimensions: Not provided/);
  assert.doesNotMatch(html, /Quantity:/);
  for (const action of ["Edit", "Download PDF", "Duplicate", "Archive quotation"])
    assert.ok(html.includes(action), `${action} must remain available from quotation details`);
  assert.doesNotMatch(html, /Download Image/);
  assert.doesNotMatch(html, /Print \/ Save PDF/);

  const archive = await quotationsPage(
    new Request("http://localhost:3000/admin/quotations", {
      method: "POST",
      headers: { ...authHeaders(), "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        csrf: csrfToken(env, user, "/admin/quotations"),
        action: "archive",
        quotation_id: id,
        revision: "2024-02-03T00:00:00.000Z",
        confirm: "yes",
      }),
    }),
    env,
  );
  assert.equal(archive.status, 303);
  assert.ok(sql.prepare("SELECT archived_at FROM quotations WHERE id=?").get(id)!.archived_at);
  const archivedDetail = await quotationsPage(
    new Request(`http://localhost:3000/admin/quotations?id=${id}`, { headers: authHeaders() }),
    env,
  );
  assert.equal(archivedDetail.status, 200, "archived quotations remain available by direct detail link");
});

test("switching a quotation from Air to Sea re-prices it: old override and typed Ni Hao cost are dropped", async () => {
  const { sql, env, user } = quotationDatabase();
  const post = (fields: Record<string, string>) =>
    quotationsPage(
      new Request("http://localhost:3000/admin/quotations", {
        method: "POST",
        headers: { ...authHeaders(), "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ csrf: csrfToken(env, user, "/admin/quotations"), ...fields }),
      }),
      env,
    );
  const base = { status: "Draft", quotation_date: "2026-11-17", customer_name: "Air Customer", cbm: "4.43", weight: "740", units: "0" };
  assert.equal((await post({ ...base, action: "save", freight_type: "Air Freight", item: "Ordinary Items", override_amount: "444030", override_reason: "Special rate", nihao_cost: "311600" })).status, 303);
  const saved = sql.prepare("SELECT id, override_amount, backend_cost, backend_cost_source FROM quotations LIMIT 1").get() as { id: string; override_amount: number; backend_cost: number; backend_cost_source: string };
  assert.equal(saved.override_amount, 44_403_000);
  assert.equal(saved.backend_cost_source, "actual");

  // The edit form sends the old values back unchanged; only the freight type and item change.
  const res = await post({ ...base, action: "update", quotation_id: saved.id, freight_type: "Sea Freight", item: "Solar panels", override_amount: "444030.00", override_reason: "Special rate", nihao_cost: "311600.00" });
  assert.equal(res.status, 303);
  const updated = sql.prepare("SELECT freight_type, override_amount, calculated_amount, final_amount, backend_cost, backend_cost_source FROM quotations WHERE id=?").get(saved.id) as Record<string, unknown>;
  assert.equal(updated.freight_type, "Sea Freight");
  assert.equal(updated.override_amount, null);
  assert.equal(updated.final_amount, updated.calculated_amount);
  assert.notEqual(updated.backend_cost, 31_160_000);
  assert.equal(updated.backend_cost_source, "estimate");

  // A new override typed while switching back is kept.
  await post({ ...base, action: "update", quotation_id: saved.id, freight_type: "Air Freight", item: "Ordinary Items", override_amount: "450000", override_reason: "New air rate", nihao_cost: "" });
  const back = sql.prepare("SELECT override_amount, final_amount FROM quotations WHERE id=?").get(saved.id) as Record<string, unknown>;
  assert.equal(back.override_amount, 45_000_000);
  assert.equal(back.final_amount, 45_000_000);
});

test("quotation edit script clears the override and goes back to the Ni Hao estimate when the freight type changes", () => {
  const js = readFileSync("public/admin-quotation-cargo.js", "utf8");
  assert.match(js, /Air <-> Sea re-prices the whole quotation[\s\S]*overrideAmount\.value = ""/);
  assert.match(js, /select\[name="freight_type"\]'\)\?\.addEventListener\("change", \(\) => \{\s*niHaoInput\.dataset\.auto = "1";/);
});

test("quotation next step follows the status, the valid-until date and the shipments", () => {
  const next = (more: Partial<Parameters<typeof quotationNextStep>[0]>) =>
    quotationNextStep({ status: "Draft", archived: false, validUntil: "2026-12-25", niHaoCost: true, shipments: 0, today: "2026-12-22", ...more });
  assert.deepEqual(next({}), { text: "Send the quotation, then change the status to Sent.", message: "sent", done: false });
  assert.match(next({ validUntil: "2026-12-08" }).text, /^Still a draft, and the price was valid until Dec 8\./);
  assert.equal(next({ validUntil: "2026-12-22" }).message, "sent", "still valid on the last day");
  assert.doesNotMatch(next({ validUntil: "2026-12-22" }).text, /valid until/);
  assert.equal(next({ status: "Sent" }).message, "follow-up");
  assert.match(next({ status: "Sent", validUntil: "2026-12-08" }).text, /Check the price, then follow up/);
  assert.equal(next({ niHaoCost: false }).message, "nihao-quote-request");
  assert.match(next({ status: "Approved" }).text, /Create the shipment/);
  assert.equal(next({ status: "Approved", shipments: 1 }).done, true);
  for (const closed of [{ status: "Cancelled" }, { archived: true }]) assert.deepEqual([next(closed).done, next(closed).message], [true, ""]);
});

test("quotation messages: WhatsApp and Send email go to the customer, Ni Hao is chosen by hand, and the email uses the edited text", async (t) => {
  const { sql, env, user } = quotationDatabase();
  env.RESEND_API_KEY = "test";
  const mails: { to: string[]; subject: string; text: string }[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: { body: string }) => { mails.push(JSON.parse(init.body)); return new Response("{}"); });
  const post = (fields: Record<string, string>) => quotationsPage(new Request("http://localhost:3000/admin/quotations", {
    method: "POST", headers: { ...authHeaders(), "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ csrf: csrfToken(env, user, "/admin/quotations"), ...fields }),
  }), env);
  const view = async (query: string) => (await quotationsPage(new Request(`http://localhost:3000/admin/quotations?${query}`, { headers: authHeaders() }), env)).text();
  const base = { status: "Draft", quotation_date: "2026-12-05", freight_type: "Sea Freight", item: "Bags", cbm: "0.2", weight: "20", units: "0" };
  await post({ ...base, action: "save", customer_name: "Maria Santos", mobile: "0917 123 4567", email: "maria@example.com" });
  const id = String(sql.prepare("SELECT id FROM quotations").get()!.id);
  const html = await view(`id=${id}`);
  assert.equal((html.match(/https:\/\/wa\.me\/639171234567/g) ?? []).length, 6);
  assert.equal((html.match(/>Send email</g) ?? []).length, 6);
  assert.equal((html.match(/https:\/\/wa\.me\/\?text=/g) ?? []).length, 1, "the Ni Hao request opens WhatsApp without a number");
  assert.equal((html.match(/href="mailto:\?subject=/g) ?? []).length, 1);
  assert.equal((html.match(/<details class="customer-notification"/g) ?? []).length, 7);

  const email = { action: "email_quotation", quotation_id: id, stage: "sent", message: "Edited text" };
  assert.equal((await post(email)).status, 303);
  assert.deepEqual([mails.length, mails[0]!.to, mails[0]!.text], [1, ["maria@example.com"], "Edited text"]);
  assert.match(mails[0]!.subject, /^Your KargoDoor PH shipping quotation \| KD-Q-/);
  assert.equal(sql.prepare("SELECT status FROM quotations").get()!.status, "Draft");
  assert.match(await view(`id=${id}&emailed=sent`), /Quotation Sent emailed to the customer/);
  assert.equal((await post(email)).status, 409, "a double tap sends once");
  assert.equal((await post({ ...email, stage: "nihao-quote-request" })).status, 400);
  assert.equal(mails.length, 1);

  // "FB Messenger" as the contact number: no customer chat to open and no email to send.
  await post({ ...base, action: "update", quotation_id: id, customer_name: "Maria Santos", mobile: "FB Messenger", email: "" });
  const messenger = await view(`id=${id}`);
  assert.doesNotMatch(messenger, /wa\.me\/\d|>Send email</);
  assert.match(messenger, /Add a Philippine mobile number for WhatsApp and an email address to send email/);
  assert.equal((await post({ ...email, stage: "follow-up" })).status, 400);
});

test("live profit counts the special discount and the additional fee", () => {
  const js = readFileSync("public/admin-quotation-cargo.js", "utf8");
  assert.match(js, /const customerPays = customerCharge - discount \+ fee;/);
  assert.match(js, /const gross = customerPays - supplierCost;/);
  assert.match(js, /\(gross \/ customerPays\)/);
});

test("the FCL Quotation tab finds the freight type after it moved out of the cargo section", () => {
  const js = readFileSync("public/admin-quotation-cargo.js", "utf8");
  const fcl = js.slice(js.lastIndexOf("(() => {", js.indexOf("const fclMode")), js.indexOf("const validPositive"));
  assert.match(fcl, /const freight = form\?\.querySelector\('select\[name="freight_type"\]'\)/);
  assert.match(fcl, /freight\.value = "Full Container";\s+freight\.dispatchEvent\(new Event\("change"/);
  assert.match(fcl, /Number\(converter\?\.dataset\.containerQuantity\) >= 1/, "A saved 0 must not block saving a container quotation");
});
