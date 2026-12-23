import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import type { D1Database } from "@cloudflare/workers-types";
import { detectTouch, encodeSource, nextSource, readSource, UNKNOWN_CHANNEL, NOT_RECORDED, type StoredSource } from "../lib/inquiry-source";
import { linkQuotationToLead, readInquirySources, saveInquirySource, setInquirySource, sourceDetail } from "../lib/admin/inquiry-source";
import { addInquiry, sizeNotGiven } from "../lib/admin/add-inquiry";
import { readSourceReport } from "../lib/admin/source-report";
import { leadMessages } from "../lib/admin/leads";
import type { AdminUser } from "../lib/admin/security";

const site = "https://kargodoorph.com";
const channel = (path: string, referrer = "") => detectTouch(site + path, referrer)?.c ?? null;
const NOW = "2026-12-23T03:00:00.000Z";
const user = { id: "u1", name: "Em", email: "e@example.test", role: "owner" } as unknown as AdminUser;

/** Every admin migration in order, so 0059 is tested on the real tables. */
function setup(upTo = "9999") {
  const sql = new DatabaseSync(":memory:");
  for (const file of readdirSync("migrations/admin").filter((name) => name.endsWith(".sql") && name.slice(0, 4) <= upTo).sort()) sql.exec(readFileSync(`migrations/admin/${file}`, "utf8"));
  sql.exec("INSERT INTO admin_users (id,name,email,role,created_at,updated_at) VALUES ('u1','Em','e@example.test','owner','x','x')");
  const prepare = (query: string) => {
    let args: unknown[] = [];
    return {
      bind(...v: unknown[]) { args = v; return this; },
      async all() { return { results: sql.prepare(query).all(...(args as never[])) }; },
      async first() { return sql.prepare(query).get(...(args as never[])) ?? null; },
      async run() { return { meta: sql.prepare(query).run(...(args as never[])) }; },
    };
  };
  return { sql, db: { prepare } as unknown as D1Database };
}
const request = (source?: StoredSource) => ({ headers: new Headers(source ? { cookie: `other=1; kd_src=${encodeSource(source)}` } : {}) });
const seen = (path: string, referrer = "") => nextSource(null, detectTouch(site + path, referrer), path)!;

test("sources are read from link tags and the website that sent the visitor", () => {
  assert.equal(channel("/", "https://www.google.com/"), "Google Search");
  assert.equal(channel("/", "https://www.google.com.ph/"), "Google Search");
  assert.equal(channel("/?gclid=abc", "https://www.google.com/"), "Google Ads");
  assert.equal(channel("/?utm_source=google&utm_medium=cpc"), "Google Ads");
  assert.equal(channel("/?utm_source=gbp&utm_medium=organic", "https://www.google.com/"), "Google Business Profile");
  assert.equal(channel("/", "https://l.facebook.com/"), "Facebook");
  assert.equal(channel("/?utm_source=facebook&utm_medium=paid_social&fbclid=x", "https://l.facebook.com/"), "Facebook Ads");
  assert.equal(channel("/", "https://l.instagram.com/"), "Instagram");
  assert.equal(channel("/", "https://l.messenger.com/"), "Messenger");
  assert.equal(channel("/", "https://www.tiktok.com/"), "TikTok");
  assert.equal(channel("/?ref=KDOOR-1234"), "Referral");
  assert.equal(channel("/", "https://chatgpt.com/"), "AI assistant");
  assert.equal(channel("/", "https://news.example.com/"), "Other website");
});

test("nothing is guessed: a click ID is not an ad, look-alike sites are not Google", () => {
  assert.equal(channel("/?fbclid=x"), "Facebook or Instagram");
  assert.equal(channel("/?fbclid=x", "https://m.facebook.com/"), "Facebook");
  assert.equal(channel("/", "https://google.evil.example/"), "Other website");
  assert.equal(channel("/", "https://notfacebook.com/"), "Other website");
  assert.equal(channel("/"), null);
  assert.equal(seen("/").latest.c, UNKNOWN_CHANNEL);
  assert.equal(channel("/rates-calculator", site + "/"), null, "our own pages are not a source");
  assert.equal(channel("/customer", "https://accounts.google.com/"), null, "signing in is not a source");
});

test("a later direct visit keeps the known source; a new known source becomes the latest", () => {
  const google = seen("/faq", "https://www.google.com/");
  assert.equal(nextSource(google, null, "/"), null);
  const both = nextSource(google, detectTouch(site + "/", "https://l.facebook.com/"), "/")!;
  assert.deepEqual([both.first.c, both.latest.c, both.first.path], ["Google Search", "Facebook", "/faq"]);
  assert.deepEqual(JSON.parse(JSON.stringify(readSource(`a=1; kd_src=${encodeSource(both)}`))), JSON.parse(JSON.stringify(both)));
});

test("a broken or edited cookie is refused, and personal details in tags are dropped", () => {
  for (const bad of ["kd_src=%", "kd_src=not-json", `kd_src=${"a".repeat(4000)}`, `kd_src=${encodeURIComponent('{"latest":{"c":"<script>"}}')}`, `kd_src=${encodeURIComponent('{"latest":{"c":"Repeat customer"}}')}`, ""]) assert.equal(readSource(bad), null);
  assert.equal(detectTouch(site + "/?utm_source=facebook&utm_campaign=juan@example.com", "")?.campaign, undefined);
  assert.equal(detectTouch(site + "/?utm_source=facebook&utm_campaign=09171234567", "")?.campaign, undefined);
  assert.equal(detectTouch(site + "/?utm_source=facebook&utm_campaign=<b>xmas</b>", "")?.campaign, "bxmas/b");
});

test("the source is saved with the inquiry; the client's own answer only fills a gap", async () => {
  const { db } = setup();
  await saveInquirySource(db, "lead", "a", request(seen("/faq", "https://www.google.com/")));
  await saveInquirySource(db, "signup", "b", request(seen("/")), { heardFrom: "TikTok" });
  await saveInquirySource(db, "signup", "c", request(seen("/", "https://www.google.com/")), { heardFrom: "Facebook" });
  await saveInquirySource(db, "lead", "d", request());
  const leads = await readInquirySources(db, "lead", ["a", "d"]), signups = await readInquirySources(db, "signup", ["b", "c"]);
  assert.equal(leads.get("a")?.channel, "Google Search");
  assert.equal(leads.has("d"), false, "no cookie: Not recorded, not guessed");
  assert.deepEqual([signups.get("b")?.channel, signups.get("b")?.set_by], ["TikTok", "customer"]);
  assert.equal(signups.get("c")?.channel, "Google Search");
  await setInquirySource(db, "lead", "a", "WhatsApp");
  assert.match(sourceDetail((await readInquirySources(db, "lead", ["a"])).get("a")), /^WhatsApp \(first page: \/faq, set by our team\)$/);
  await assert.rejects(setInquirySource(db, "lead", "a", "Made up"));
});

test("before migration 0059 nothing breaks: inquiries save, pages read as Not recorded", async () => {
  const { sql, db } = setup("0058");
  await saveInquirySource(db, "lead", "a", request(seen("/", "https://www.google.com/")));
  await linkQuotationToLead(db, "q", "00000000-0000-4000-8000-000000000001");
  assert.equal((await readInquirySources(db, "lead", ["a"])).size, 0);
  sql.exec(`INSERT INTO leads (id,lead_code,full_name,phone,service_type,cbm,weight_kg,estimated_rate,consent,created_at,updated_at) VALUES ('a','L1','Ana','Not given','Sea Freight',1,1,1,1,'${NOW}','x')`);
  const report = await readSourceReport(db, "2026-12-01", "2027-01-01");
  assert.equal(report.ready, false);
  assert.deepEqual(report.rows.map((row) => [row.channel, row.inquiries]), [[NOT_RECORDED, 1]]);
});

const form = (values: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(values)) f.set(k, v); return f; };

test("Add inquiry saves a lead with its source, sends nothing and invents no size", async () => {
  const { sql, db } = setup();
  const id = await addInquiry(db, form({ full_name: "Maria Santos", channel: "Messenger", item: "Bags", contacted: "Yes" }), user, NOW);
  const lead = sql.prepare("SELECT * FROM leads WHERE id=?").get(id) as Record<string, unknown>;
  assert.equal(lead.phone, "Not given");
  assert.equal(lead.contacted_status, "Yes");
  assert.equal(lead.followup_started_at, NOW, "follow-up reminders start");
  assert.equal(sizeNotGiven(lead), true);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM lead_emails").get()!.n, 0);
  const first = leadMessages(lead)[0].body;
  assert.doesNotMatch(first, /0\.001|₱0|Calculator/);
  const sized = await addInquiry(db, form({ full_name: "Ben", channel: "Phone call", cbm: "1", weight: "200" }), user, NOW);
  assert.equal(sql.prepare("SELECT estimated_rate AS n FROM leads WHERE id=?").get(sized)!.n, 953000);
  const half = await addInquiry(db, form({ full_name: "Cy", channel: "Viber", weight: "30" }), user, NOW);
  assert.match(String(sql.prepare("SELECT notes FROM leads WHERE id=?").get(half)!.notes), /Size so far: 30 kg/);
  await assert.rejects(addInquiry(db, form({ full_name: "No source" }), user, NOW), /where the inquiry came from/);
});

test("a paid shipment is credited once, to the inquiry it is linked to", async () => {
  const { sql, db } = setup();
  const A = "00000000-0000-4000-8000-00000000000a", Q = "00000000-0000-4000-8000-0000000000aa";
  sql.exec("PRAGMA foreign_keys=OFF");
  sql.exec(`INSERT INTO customers (id,customer_code,full_name,mobile,created_at,updated_at) VALUES ('c1','KDOOR-1111','Ana','09171234567','${NOW}','x')`);
  const lead = sql.prepare("INSERT INTO leads (id,lead_code,full_name,phone,service_type,cbm,weight_kg,estimated_rate,consent,created_at,updated_at) VALUES (?,?,?,'Not given','Sea Freight',1,1,1,1,?,'x')");
  lead.run(A, "L1", "Ana", NOW); lead.run("b", "L2", "Ben", NOW); lead.run("t", "L3", "TEST - Em", NOW); lead.run("old", "L4", "Old", "2026-01-01T00:00:00Z");
  sql.exec(`INSERT INTO customer_signups (id,full_name,mobile,email,address,password_hash,password_salt,password_n,password_r,password_p,password_key_length,status,customer_id,created_at,updated_at)
    VALUES ('s','Ana','09171234567','a@b.co','Manila','${"h".repeat(32)}','${"s".repeat(16)}',16384,8,1,32,'Approved','c1','${NOW}','x')`);
  sql.exec(`INSERT INTO quotations (id,quotation_number,status,freight_type,quotation_date,valid_until,prepared_by,customer_snapshot,cargo_snapshot,pricing_snapshot,calculated_amount,final_amount,prepared_by_admin_user_id,created_at,updated_at)
    VALUES ('${Q}','KD-Q-1','Approved','Sea Freight','2026-12-23','2026-12-30','Em','{}','{}','{}',100,100,'u1','${NOW}','x')`);
  await linkQuotationToLead(db, Q, A);
  sql.exec(`INSERT INTO shipments (id,customer_id,source_quotation_id,service_type,china_warehouse,cbm,weight_kg,shipping_charge,delivery_charge,payment_status,status,created_at,updated_at) VALUES ('sh','c1','${Q}','Sea Freight','Guangzhou',1,1,500000,0,'Paid','Delivered','${NOW}','x')`);
  sql.exec(`INSERT INTO invoices (id,invoice_number,customer_id,shipment_id,subtotal,delivery_charge,total,status,created_at,updated_at) VALUES ('i','INV1','c1','sh',500000,0,500000,'Partial','${NOW}','x')`);
  sql.exec(`INSERT INTO payments (id,invoice_id,customer_id,amount,payment_method,payment_date,created_at) VALUES ('p','i','c1',500000,'GCash','2026-12-23','${NOW}')`);
  await saveInquirySource(db, "lead", A, request(seen("/", "https://www.google.com/")));
  await saveInquirySource(db, "signup", "s", request(seen("/", "https://l.facebook.com/")));
  const { rows, total } = await readSourceReport(db, "2026-12-20", "2026-12-24");
  const by = Object.fromEntries(rows.map((row) => [row.channel, row]));
  assert.deepEqual([by["Google Search"].quotations, by["Google Search"].shipments, by["Google Search"].paidShipments, by["Google Search"].paid], [1, 1, 1, 500000]);
  assert.deepEqual([by.Facebook.signups, by.Facebook.shipments], [1, 0], "not credited twice");
  assert.equal(by[NOT_RECORDED].leads, 1);
  assert.deepEqual([total.inquiries, total.paid], [3, 500000], "TEST and older inquiries are left out");
});
