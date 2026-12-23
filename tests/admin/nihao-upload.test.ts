import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import type { D1Database } from "@cloudflare/workers-types";
import type { AdminEnv } from "../../lib/admin/security";
import { autoDraftInvoice } from "../../lib/admin/billing";
import { readShipmentFilters, shipmentWhere } from "../../lib/admin/shipment-list";
import { handleAdmin } from "../../lib/admin/handler";
import { kdoorCode, niHaoPreview, niHaoStatus, niHaoUploadRequest, parseCsv, planNiHaoUpload, planStatusChanges, readNiHaoExport, type LinkShipment } from "../../lib/admin/nihao-upload";

const head = '"Customer","Tracking Number","Container Code","China Received Date","PH Warehouse Received Date","Box Label","Courier Number","Weight (kg)","CBM","Description","Package","Client Remarks","Length","Width","Height","Packages in Warehouse","Status"';
const line = (tracking: string, label: string, courier = "", customer = "KDOOR") =>
  `"${customer}","${tracking}","GG001","2026-12-01","","${label}","${courier}","3","0.02","Goods, mixed","1","","34","26","20","1","china_port"`;
const csv = (...lines: string[]) => `\uFEFF${[head, ...lines].join("\r\n")}\r\n`;
const ship = (id: string, code: string, saved = "", more: Partial<LinkShipment> = {}): LinkShipment => ({
  id, tracking_number: `KDSEA-${id}`, customer_code: code, item: "Goods", service_type: "Sea Freight", status: "China Port", cbm: 0.02, weight: 3, courier: null, archived: false, saved, ...more,
});
const plan = (shipments: LinkShipment[], ...lines: string[]) => planNiHaoUpload(readNiHaoExport(csv(...lines)), shipments);

test("reads quoted CSV and refuses other files", () => {
  assert.deepEqual(parseCsv('\uFEFFa,"b, ""c""\nd"\r\n\r\n1,2'), [["a", 'b, "c"\nd'], ["1", "2"]]);
  assert.throws(() => parseCsv('a,"b'), /cut off/);
  assert.throws(() => readNiHaoExport("Name,Phone\nA,1"), /not Ni Hao's All Orders export/);
  assert.throws(() => readNiHaoExport(csv()), /no orders/);
  assert.equal(readNiHaoExport(csv(line("9000000001", "KDOOR-1001")))[0].description, "Goods, mixed");
});

test("KDOOR code from a box label needs exactly 4 digits", () => {
  for (const label of ["KDOOR1001", "KDOOR-1001", "TD KDOOR-1001", "AIR kdoor 1001"]) assert.equal(kdoorCode(label), "KDOOR-1001");
  for (const label of ["", "KDOOR", "KDOOR-001", "KDOOR-10011", "KDOOR-1001 / KDOOR-1002"]) assert.equal(kdoorCode(label), null);
});

test("saved number wins over the box label code, then a single code match is proposed", () => {
  const result = plan([ship("1", "KDOOR-1001", "9000000001"), ship("2", "KDOOR-1001"), ship("3", "KDOOR-1002")],
    line("9000000001", "KDOOR"), line("9000000002", "KDOOR1001"));
  assert.deepEqual(result.linked.map((item) => item.shipment.id), ["1"]);
  assert.deepEqual(result.save.map((item) => [item.row.tracking, item.shipment.id]), [["9000000002", "2"]]);
  assert.equal(result.needs.length + result.conflicts.length, 0);
});

test("package suffix: the same order is linked only when nothing else shares it", () => {
  assert.equal(plan([ship("1", "KDOOR-1001", "9000000001-1")], line("9000000001", "KDOOR-1001")).linked.length, 1);
  const two = plan([ship("1", "KDOOR-1001", "9000000001-1")], line("9000000001-1", "KDOOR-1001"), line("9000000001-2", "KDOOR-1001"));
  assert.deepEqual([two.linked.length, two.needs.length], [1, 1]);
  assert.equal(plan([ship("1", "KDOOR-1001", "9000000001-1")], line("9000000001-2", "KDOOR-1001")).linked.length, 0);
});

test("anything unsure goes to Needs a match, never by customer name", () => {
  const shipments = [ship("1", "KDOOR-1001"), ship("2", "KDOOR-1001", "", { courier: "sf123" }), ship("3", "KDOOR-1002"), ship("4", "KDOOR-1003", "", { status: "Cancelled" })];
  const result = plan(shipments,
    line("9000000001", "KDOOR-1001", "SF123"), // two open shipments
    line("9000000002", "", "", "KDOOR1002"), // customer name says 1002, label blank
    line("9000000003", "KDOOR-002"), // typo
    line("9000000004", "KDOOR-1003"), // only a cancelled shipment
    line("9000000005", "KDOOR-1002"), line("9000000006", "KDOOR-1002")); // two orders, one shipment
  assert.equal(result.save.length, 0);
  assert.equal(result.needs.length, 6);
  assert.equal(result.needs[0].options[0].id, "2");
  assert.equal(result.needs[0].courierMatch?.id, "2");
  assert.deepEqual(result.needs[4].options.map((item) => item.id), ["3"]);
  assert.match(result.needs[1].reason, /blank/);
  assert.match(result.needs[2].reason, /no full KDOOR code/);
  assert.ok(result.needs.every((item) => item.options.every((shipment) => shipment.id !== "4")));
});

test("a single code match with a very different size and weight is not proposed", () => {
  const far = plan([ship("1", "KDOOR-1001", "", { cbm: 2, weight: 300 })], line("9000000001", "KDOOR-1001"));
  assert.equal(far.save.length, 0);
  assert.match(far.needs[0].reason, /very different/);
  assert.equal(plan([ship("1", "KDOOR-1001", "", { cbm: 0.05 })], line("9000000001", "KDOOR-1001")).save.length, 1);
});

test("conflicts are reported, not saved", () => {
  const result = plan([ship("1", "KDOOR-1001", "9000000001"), ship("2", "KDOOR-1002", "9000000002"), ship("3", "KDOOR-1002", "9000000002")],
    line("9000000001", "KDOOR-1002"), line("9000000002", "KDOOR-1002"), line("", "KDOOR-1001"), line("2.61E+09", "KDOOR-1001"),
    line("9000000003", "KDOOR-1001"), line("9000000003", "KDOOR-1002"));
  assert.equal(result.conflicts.length, 5);
  assert.equal(result.save.length + result.needs.length + result.linked.length, 0);
});

function setup() {
  const sql = new DatabaseSync(":memory:");
  for (const file of readdirSync("migrations/admin").filter((name) => name.endsWith(".sql")).sort()) sql.exec(readFileSync(`migrations/admin/${file}`, "utf8"));
  sql.exec("INSERT INTO admin_users VALUES ('u1','Admin','admin@example.test','admin','2026-01-01','2026-01-01'),('u2','Viewer','viewer@example.test','viewer','2026-01-01','2026-01-01')");
  const insertCustomer = sql.prepare("INSERT INTO customers (id,customer_code,full_name,mobile,created_at,updated_at) VALUES (?,?,?,?,?,?)");
  insertCustomer.run("c1", "KDOOR-1001", "One", "+639170000001", "2026-01-01", "2026-01-01");
  const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
  const insert = sql.prepare("INSERT INTO shipments (id,customer_id,tracking_number,service_type,china_warehouse,cbm,weight_kg,status,shipping_charge,delivery_charge,payment_status,created_at,updated_at) VALUES (?,'c1',?,'Sea Freight','Guangzhou',0.02,3,'China Warehouse',0,0,'Unpaid','2026-01-01','2026-01-01')");
  insert.run(id(1), "KDSEA-000001");
  insert.run(id(2), "KDSEA-000002");
  sql.prepare("INSERT INTO shipment_nihao_details (shipment_id,nihao_no,nihao_tracking,updated_at) VALUES (?,'77','9000000001','2026-01-01')").run(id(1));
  const prepare = (query: string) => {
    let args: unknown[] = [];
    const statement = {
      bind(...values: unknown[]) { args = values; return statement; },
      async first() { return sql.prepare(query).get(...(args as never[])) ?? null; },
      async all() { return { results: sql.prepare(query).all(...(args as never[])) }; },
      async run() { return { meta: sql.prepare(query).run(...(args as never[])) }; },
    };
    return statement;
  };
  const db = { prepare, batch: async (list: ReturnType<typeof prepare>[]) => { const results = []; for (const item of list) results.push(await item.run()); return results; } } as unknown as D1Database;
  const env = (email = "admin@example.test") => ({ ADMIN_DB: db, ADMIN_ORIGIN: "http://localhost:8787", ADMIN_CSRF_SECRET: "x".repeat(40), ADMIN_LOCAL_DEV: "true", LOCAL_ADMIN_EMAIL: email }) as unknown as AdminEnv;
  return { sql, env, id };
}
const url = "http://localhost:8787/admin/nihao-upload";
const post = (values: [string, string | File][]) => {
  const body = new FormData();
  for (const [name, value] of values) body.append(name, value as string);
  return new Request(url, { method: "POST", body });
};

test("every row that is not linked yet has an Ignore button; linked rows do not", () => {
  const result = plan([ship("1", "KDOOR-1001", "9000000001"), ship("2", "KDOOR-1002"), ship("3", "KDOOR-1003", "9000000003")],
    line("9000000001", "KDOOR-1009"), line("9000000002", "KDOOR-1002"), line("9000000003", "KDOOR-1003"), line("9000000004", ""));
  assert.deepEqual([result.conflicts, result.save, result.linked, result.needs].map((list) => list.length), [1, 1, 1, 1]);
  const html = niHaoPreview(result, "1.x");
  assert.deepEqual([...html.matchAll(/data-nihao-ignore aria-label="Ignore (\d+)"/g)].map((match) => match[1]).sort(), ["9000000001", "9000000002", "9000000004"]);
});

test("preview saves nothing; confirm saves only the Ni Hao number and logs it", async () => {
  const { sql, env, id } = setup();
  const token = (html: string) => html.match(/name="csrf" value="([^"]+)"/)![1];
  const start = await (await niHaoUploadRequest(new Request(url), env())).text();
  assert.match(start, /href="\/admin\/shipments" data-also="\/admin\/nihao-upload">Shipments</);
  assert.doesNotMatch(start, />Ni Hao Upload</, "opened from the Shipments page, not the menu");
  const shipments = () => JSON.stringify(sql.prepare("SELECT * FROM shipments ORDER BY id").all());
  const details = () => sql.prepare("SELECT shipment_id,nihao_no,nihao_tracking FROM shipment_nihao_details ORDER BY shipment_id").all().map((row) => ({ ...row }));
  const [shipmentsBefore, detailsBefore] = [shipments(), details()];

  const file = new File([csv(line("9000000001", "KDOOR-1001"), line("9000000002", "KDOOR1001"))], "orders.csv", { type: "text/csv" });
  const preview = await (await niHaoUploadRequest(post([["csrf", token(start)], ["file", file]]), env())).text();
  assert.match(preview, /Nothing is saved yet/);
  assert.deepEqual(details(), detailsBefore);
  const link = preview.match(/type="checkbox" name="link" value="([^"]+)"/)![1];
  assert.equal(link, `${id(2)}|9000000002|`);

  const confirm = (...links: string[]) => niHaoUploadRequest(post([["csrf", token(preview)], ["action", "confirm"], ...links.filter(Boolean).map((value): [string, string] => ["apply", JSON.stringify({ id: value.split("|")[0], links: [value] })])]), env());
  assert.match(await (await confirm(link, "")).text(), /Ni Hao number added: 9000000002/);
  assert.equal(details()[1].nihao_tracking, "9000000002");
  assert.equal(shipments(), shipmentsBefore, "status and every other shipment field stay the same");
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM activity_log WHERE notes='Ni Hao CSV upload'").get()!.n, 1);

  // Pressing Confirm twice or from an old preview changes nothing.
  assert.match(await (await confirm(link)).text(), /Already saved on KDSEA-000002/);
  assert.match(await (await confirm(`${id(2)}|9000000003|`)).text(), /changed after the preview/);
  // A second package is added after the first; the other Ni Hao details stay.
  await confirm(`${id(1)}|9000000004|9000000001`, `${id(1)}|9000000005|9000000001`);
  assert.deepEqual(details()[0], { shipment_id: id(1), nihao_no: "77", nihao_tracking: "9000000001, 9000000004, 9000000005" });
});

test("Shipments search finds a Ni Hao tracking number", () => {
  const { sql, id } = setup();
  const find = (q: string) => {
    const where = shipmentWhere(readShipmentFilters(new URLSearchParams({ q })));
    return sql.prepare(`SELECT s.id FROM shipments s JOIN customers c ON c.id = s.customer_id WHERE s.archived_at IS NULL ${where.sql} ORDER BY s.id`).all(...(where.bindings as never[])).map((row) => row.id);
  };
  assert.deepEqual(find("9000000001"), [id(1)]);
  assert.deepEqual(find("9999"), []);
  assert.deepEqual(find("KDSEA-000002"), [id(2)]);
});

test("viewers, old forms and wrong files are refused", async () => {
  const { sql, env } = setup();
  assert.equal((await niHaoUploadRequest(new Request(url), env("viewer@example.test"))).status, 403);
  assert.equal((await niHaoUploadRequest(post([["csrf", "1.x"], ["action", "confirm"], ["apply", "{}"]]), env())).status, 403);
  const csrf = (await (await niHaoUploadRequest(new Request(url), env())).text()).match(/name="csrf" value="([^"]+)"/)![1];
  assert.match(await (await niHaoUploadRequest(post([["csrf", csrf], ["file", new File(["PK\u0003\u0004"], "orders.xlsx")]]), env())).text(), /Excel workbook/);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM shipment_nihao_details").get()!.n, 1);
});

test("Ni Hao statuses in our words, the furthest one counts", () => {
  for (const [theirs, ours] of [["china_warehouse", "China Warehouse"], ["china_port", "China Port"], ["china_custom", "China Port"], ["sea_transit", "Sea Transit"],
    ["manila_port", "Manila Port"], ["gatepass,manila_port", "Gatepass"], ["malabon_warehouse", "Malabon Warehouse"], ["ready_for_delivery", "Malabon Warehouse"],
    ["received,malabon_warehouse", "Delivered"], ["delivered", "Delivered"], ["cancelled", null], ["", null], ["something_new", null]] as const)
    assert.equal(niHaoStatus(theirs, "Sea Freight"), ours, theirs);
  assert.equal(niHaoStatus("sea_transit", "Air Freight"), "Air Transit");
});

test("status changes only go forward, and several packages follow the one furthest behind", () => {
  const pair = (shipment: LinkShipment, ...orders: [string, string][]) => orders.map(([tracking, status]) => ({ row: { tracking, status }, shipment }));
  const result = planStatusChanges([
    ...pair(ship("1", "KDOOR-1001", "9000000001"), ["9000000001", "manila_port"]),
    ...pair(ship("2", "KDOOR-1001", "9000000002"), ["9000000002", "china_port"]),
    ...pair(ship("3", "KDOOR-1001", "9000000003", { status: "Delivered" }), ["9000000003", "malabon_warehouse"]),
    ...pair(ship("4", "KDOOR-1001", "9000000004, 9000000005"), ["9000000004", "received"], ["9000000005", "sea_transit"]),
    ...pair(ship("5", "KDOOR-1001", "9000000006, 9000000007"), ["9000000006", "gatepass"]),
    ...pair(ship("6", "KDOOR-1001", "9000000008", { status: "Cancelled" }), ["9000000008", "gatepass"]),
    ...pair(ship("7", "KDOOR-1001", "9000000009"), ["9000000009", "something_new"]),
    ...pair(ship("8", "KDOOR-1001", "9000000010-1"), ["9000000010", "sea_transit"]),
  ]);
  assert.deepEqual(result.changes.map((item) => [item.shipment.id, item.to, item.missing.length]),
    [["1", "Manila Port", 0], ["4", "Sea Transit", 0], ["5", "Gatepass", 1], ["8", "Sea Transit", 0]]);
  assert.deepEqual(result.held.map((item) => item.shipment.id), ["3", "7"]);
});

test("a Draft invoice is made only once the cargo is at Malabon", async () => {
  const { sql, env, id } = setup();
  const db = env().ADMIN_DB;
  sql.prepare("UPDATE shipments SET shipping_charge=50000, verified_cbm=0.02, verified_weight_kg=3").run();
  for (const status of ["China Warehouse", "Sea Transit", "Manila Port", "Gatepass", "Cancelled"]) {
    sql.prepare("UPDATE shipments SET status=? WHERE id=?").run(status, id(1));
    assert.equal(await autoDraftInvoice(db, id(1), "u1"), null, `${status}, even when measured`);
  }
  sql.prepare("UPDATE shipments SET status='Malabon Warehouse' WHERE id=?").run(id(1));
  assert.ok(await autoDraftInvoice(db, id(1), "u1"));
  assert.equal(await autoDraftInvoice(db, id(1), "u1"), null, "never a second one");
  // Gone straight to Delivered: still billed.
  sql.prepare("UPDATE shipments SET status='Delivered' WHERE id=?").run(id(2));
  assert.ok(await autoDraftInvoice(db, id(2), "u1"));
});

test("upload, review and confirm: statuses are saved only after the last step", async () => {
  const { sql, env, id } = setup();
  sql.prepare("UPDATE shipments SET shipping_charge=50000 WHERE id=?").run(id(1));
  const token = (html: string) => html.match(/name="csrf" value="([^"]+)"/)![1];
  const unescape = (value: string) => value.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
  const values = (html: string, name: string) => [...html.matchAll(new RegExp(`name="${name}" value="([^"]+)"`, "g"))].map((match): [string, string] => [name, unescape(match[1])]);
  const statuses = () => sql.prepare("SELECT status FROM shipments ORDER BY id").all().map((row) => row.status);
  const send = async (...fields: [string, string | File][]) => (await niHaoUploadRequest(post(fields), env())).text();
  const csrf = token(await (await niHaoUploadRequest(new Request(url), env())).text());

  const file = new File([csv(line("9000000001", "KDOOR-1001").replace("china_port", "malabon_warehouse"), line("9000000002", "KDOOR1001"))], "orders.csv");
  const preview = await send(["csrf", csrf], ["file", file]);
  assert.deepEqual(values(preview, "status"), [["status", id(1)]]);
  const review = await send(["csrf", csrf], ["action", "review"], ...values(preview, "status"), ...values(preview, "link"), ...values(preview, "order"));
  const moves = (from: string, to: string) => new RegExp(`Status now">${from}</td><td data-label="New status">${to}<`);
  assert.match(review, moves("China Warehouse", "Malabon Warehouse"));
  assert.match(review, moves("China Warehouse", "China Port"), "the newly linked shipment follows Ni Hao too");
  assert.match(review, /Add 9000000002/);
  assert.match(preview, /data-nihao-ignore aria-label="Ignore KDSEA-000001"/);
  assert.equal(review.match(/data-nihao-ignore /g)?.length, 2, "every change can be ignored on the confirm page");
  assert.deepEqual(statuses(), ["China Warehouse", "China Warehouse"]);

  const apply = values(review, "apply");
  assert.equal(apply.length, 2);
  const done = await send(["csrf", csrf], ["action", "confirm"], ...apply);
  assert.match(done, /2 shipments updated/);
  assert.match(done, /Status: China Warehouse → Malabon Warehouse/);
  assert.match(done, /Draft invoice made/);
  assert.deepEqual(statuses(), ["Malabon Warehouse", "China Port"]);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM invoices WHERE status='Draft'").get()!.n, 1);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM activity_log WHERE action='change_status' AND notes='Ni Hao CSV upload'").get()!.n, 2);

  // Pressing Yes twice changes nothing; a status can not be sent backwards.
  assert.match(await send(["csrf", csrf], ["action", "confirm"], ...apply), /changed after the preview/);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM activity_log WHERE action='change_status'").get()!.n, 2);
  assert.match(await send(["csrf", csrf], ["action", "confirm"], ["apply", JSON.stringify({ id: id(1), links: [], from: "Malabon Warehouse", to: "China Port" })]), /not valid/);
  assert.deepEqual(statuses(), ["Malabon Warehouse", "China Port"]);
});

test("Air Freight shipments are never offered or matched: Ni Hao's portal has sea cargo only", () => {
  const air = ship("1", "KDOOR-1001", "", { service_type: "Air Freight", tracking_number: "KDAIR-1" });
  const result = plan([air, ship("2", "KDOOR-1002")], line("9000000001", "KDOOR-1001"), line("9000000002", ""));
  assert.equal(result.save.length, 0);
  assert.match(result.needs[0].reason, /No open sea shipment for KDOOR-1001/);
  assert.ok(result.needs.every((item) => item.options.every((shipment) => shipment.id !== "1")));
});

test("Create shipment opens Add shipment filled in from the Ni Hao order, with its size as Verified", async (t) => {
  const { sql, env } = setup();
  const customer = "00000000-0000-4000-8000-0000000000c2";
  sql.exec(`INSERT INTO customers (id,customer_code,full_name,mobile,created_at,updated_at) VALUES ('${customer}','KDOOR-9820','Two','+639170000002','2026-01-01','2026-01-01')`);
  const row = (tracking: string, status: string) => line(tracking, "KDOOR-9820", "SF900", "x").replace("china_port", status).replace("Goods, mixed", "Silicone & cup");
  const html = niHaoPreview(plan([], row("3612220024", "china_warehouse"), row("3612220025", "cancelled")), "1.x");
  const links = [...html.matchAll(/class="button nu-new" href="([^"]+)"/g)].map((match) => match[1].replace(/&amp;/g, "&"));
  assert.equal(links.length, 1, "not for an order Ni Hao cancelled");

  const context = Symbol.for("__cloudflare-context__");
  (globalThis as Record<symbol, unknown>)[context] = { env: env(), ctx: {}, cf: {} };
  t.after(() => { delete (globalThis as Record<symbol, unknown>)[context]; });
  const open = async (link: string) => (await handleAdmin(new Request(`http://localhost:8787${link}`), "shipments")).text();
  const form = await open(links[0]);
  const value = (html: string, name: string) => html.match(new RegExp(`<input[^>]*name="${name}"[^>]*>`))?.[0].match(/value="([^"]*)"/)?.[1];
  assert.match(form, /Filled in from Ni Hao order 3612220024\. Nothing is saved yet/);
  for (const [name, expected] of [["nihao_tracking", "3612220024"], ["supplier_waybill_number", "SF900"], ["cargo_description", "Silicone &amp; cup"], ["warehouse_received_date", "2026-12-01"],
    ["cbm", "0.02"], ["weight_kg", "3"], ["verified_cbm", "0.02"], ["verified_weight_kg", "3"], ["package_quantity", "1"], ["gross_dimensions", "34 × 26 × 20 cm"]])
    assert.equal(value(form, name), expected, name);
  assert.match(form, new RegExp(`value="${customer}"\\s+selected`));
  assert.match(form, /<option value="China Warehouse" selected>/);
  assert.match(form, /name="china_warehouse" required><option value="">Choose the warehouse/);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM shipments").get()!.n, 2, "opening the page saves nothing");

  // Saved like any other new shipment, and the next upload knows the order.
  const names = [...form.matchAll(/<(?:input|select|textarea)[^>]*name="([^"]+)"/g)].map((match) => match[1]);
  const body = new URLSearchParams();
  for (const name of new Set(names.filter((name) => !["customer_search", "new", "discount_low_margin"].includes(name) && !name.startsWith("nh_"))))
    body.set(name, (value(form, name) ?? "").replace(/&amp;/g, "&"));
  for (const [name, text] of [["customer_id", customer], ["service_type", "Sea Freight"], ["status", "China Warehouse"], ["china_warehouse", "Yiwu"], ["cargo_item", "Plastic products"], ["discount_mode", "peso"], ["tracking_remarks", ""]]) body.set(name, text);
  const saved = await handleAdmin(new Request("http://localhost:8787/admin/shipments", { method: "POST", body, headers: { origin: "http://localhost:8787" } }), "shipments");
  assert.equal(saved.status, 303, await saved.text());
  const record = sql.prepare("SELECT s.*, n.nihao_tracking FROM shipments s JOIN shipment_nihao_details n ON n.shipment_id = s.id WHERE n.nihao_tracking = '3612220024'").get()!;
  assert.deepEqual([record.customer_id, record.china_warehouse, record.status, record.verified_cbm, record.verified_weight_kg, record.shipping_charge], [customer, "Yiwu", "China Warehouse", 0.02, 3, 78000]);
  assert.match(await open(links[0]), /is already on <a/, "opening it again warns instead of adding it twice");
  assert.doesNotMatch(await open("/admin/shipments?new=1"), /Ni Hao order|Choose the warehouse/, "the normal Add shipment page is unchanged");
});
