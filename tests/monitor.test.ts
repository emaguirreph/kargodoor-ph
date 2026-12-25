import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import type { D1Database } from "@cloudflare/workers-types";
import { pageLinks, pageProblem, readSiteChecks, runSiteChecks } from "../lib/monitor/site-checks";
import { sendTeamEmail } from "../lib/leads/notify";
import { readWeeklyReportStatus, runWeeklyReport } from "../lib/monitor/weekly-report";
import { siteChecksSection } from "../lib/admin/site-checks-section";

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const site = "https://kargodoorph.com";
const NOON = Date.parse("2026-12-23T04:00:00Z"); // Wednesday 12:00 PM Manila
const FRIDAY = Date.parse("2026-12-25T01:00:00Z"); // Friday 9:00 AM Manila

function setup(upTo = "9999") {
  const sql = new DatabaseSync(":memory:");
  for (const file of readdirSync("migrations/admin").filter((name) => name.endsWith(".sql") && name.slice(0, 4) <= upTo).sort()) sql.exec(readFileSync(`migrations/admin/${file}`, "utf8"));
  const prepare = (query: string, args: unknown[] = []): Record<string, unknown> => ({
    bind: (...v: unknown[]) => prepare(query, v),
    async all() { return { results: sql.prepare(query).all(...(args as never[])) }; },
    async first() { return sql.prepare(query).get(...(args as never[])) ?? null; },
    async run() { return { meta: sql.prepare(query).run(...(args as never[])) }; },
  });
  const mail: { subject: string; text: string }[] = [];
  const state = { mailDown: false };
  const tell = async (subject: string, lines: string[]) => { if (state.mailDown) throw new Error("mail down"); mail.push({ subject, text: lines.join("\n") }); };
  return { sql, db: { prepare } as unknown as D1Database, mail, tell, state };
}
const html = (path: string, body = "", head = "") => `<html><head><title>T</title><link rel="canonical" href="${site}${path}"/>${head}</head><body>${body}</body></html>`;
function website() {
  const pages: Record<string, () => Response> = {
    [`${site}/sitemap.xml`]: () => new Response(`<urlset><url><loc>${site}/</loc></url><url><loc>${site}/faq</loc></url></urlset>`),
    [`${site}/`]: () => new Response(html("/", `<a href="/faq">F</a><a href="/old?x=1#y">O</a><a href="/admin/leads">A</a><a href="/customer/login">C</a><a href="https://m.me/KargoDoorPH">M</a><a href="/logo.png">L</a>`)),
    [`${site}/faq`]: () => new Response(html("/faq")),
    [`${site}/old`]: () => new Response("", { status: 200 }),
    "https://www.kargodoorph.com/": () => new Response(null, { status: 301, headers: { location: `${site}/` } }),
    "https://kargodoor-ph.em-aguirreph.workers.dev/": () => new Response(null, { status: 301, headers: { location: `${site}/` } }),
  };
  const asked: string[] = [];
  return { pages, asked, get: async (url: string) => { asked.push(url); return pages[url]?.() ?? new Response("", { status: 404 }); } };
}

test("a page is a problem only when Google could not show it", () => {
  const ok = new Response(""), page = (head: string) => `<title>A</title>${head}`;
  const canonical = `<link href="${site}/faq" rel="canonical">`;
  assert.equal(pageProblem(`${site}/faq`, ok, page(canonical)), null);
  assert.equal(pageProblem(`${site}/`, ok, page(`<link rel="canonical" href="${site}"/>`)), null);
  assert.equal(pageProblem(`${site}/faq`, ok, page(canonical + '<meta name="robots" content="index, max-image-preview:none, max-snippet:-1">')), null);
  assert.match(pageProblem(`${site}/faq`, ok, page(canonical + '<meta name="robots" content="noindex, follow">'))!, /not to show/);
  assert.match(pageProblem(`${site}/faq`, new Response("", { headers: { "x-robots-tag": "none" } }), page(canonical))!, /not to show/);
  assert.match(pageProblem(`${site}/faq`, ok, canonical)!, /no title/);
  assert.match(pageProblem(`${site}/faq`, ok, page(""))!, /main address/);
  assert.match(pageProblem(`${site}/faq`, ok, page(`<link rel="canonical" href="${site}/">`))!, /another address/);
  assert.match(pageProblem(`${site}/faq`, new Response("", { status: 500 }), "")!, /code 500/);
});

test("only our own public pages are followed", () => {
  assert.deepEqual(pageLinks(`${site}/`, html("/", '<a href="/a">1</a><a class="x" href="b?q=1&amp;r=2#t">2</a><a href="#top">3</a><a href="/admin">4</a><a href="/api/x">5</a><a href="tel:+63">6</a><a href="https://evil.example/">7</a><a href="/f.pdf">8</a><a href="/administrator-guide">9</a>')), [`${site}/a`, `${site}/b`, `${site}/administrator-guide`]);
});

test("every page, link and forwarding address is checked, a few at a time", async () => {
  const t = setup(), w = website();
  for (let i = 0; i < 4; i++) {
    const before = w.asked.length;
    await runSiteChecks(t.db, w.get, t.tell, NOON + i * 15 * MIN);
    assert.ok(w.asked.length - before <= 4);
  }
  assert.deepEqual([...w.asked].sort(), Object.keys(w.pages).sort(), "each address once, nothing private");
  const summary = await readSiteChecks(t.db);
  assert.equal(summary.total, 6);
  assert.equal(summary.waiting, 0);
  assert.deepEqual(summary.problems, []);
  assert.equal(t.mail.length, 0);
  assert.match(siteChecksSection(summary), /No problems found/);
});

test("a problem is emailed once after two failures, and again only if it comes back", async () => {
  const t = setup(), w = website();
  let clock = NOON;
  const run = async (times: number, step = 15 * MIN) => { for (let i = 0; i < times; i++) { await runSiteChecks(t.db, w.get, t.tell, clock); clock += step; } };
  await run(4);
  w.pages[`${site}/old`] = () => new Response("", { status: 404 });
  t.sql.exec(`UPDATE site_checks SET checked_at='2026-01-01' WHERE url='${site}/old'`);
  await run(1);
  assert.equal(t.mail.length, 0, "one failure is not a problem yet");
  await run(1);
  assert.equal(t.mail.length, 1);
  assert.match(t.mail[0].text, /\/old\n {2}The link does not open \(code 404\)\.\n {2}Linked from: https:\/\/kargodoorph\.com\//);
  await run(6);
  assert.equal(t.mail.length, 1, "not repeated");
  assert.equal((await readSiteChecks(t.db)).problems.length, 1);
  w.pages[`${site}/old`] = () => new Response("ok");
  await run(1);
  assert.equal((await readSiteChecks(t.db)).problems.length, 0);
  clock = NOON + 2 * DAY;
  w.pages[`${site}/old`] = () => new Response("", { status: 500 });
  await run(12);
  assert.equal(t.mail.length, 2);
});

test("no alerts at night, and a failed email is tried again", async () => {
  const t = setup(), w = website();
  w.pages["https://www.kargodoorph.com/"] = () => new Response("copy");
  const night = Date.parse("2026-12-23T15:00:00Z"); // 11 PM Manila
  for (let i = 0; i < 6; i++) await runSiteChecks(t.db, w.get, t.tell, night + i * 15 * MIN);
  assert.equal(t.mail.length, 0);
  t.state.mailDown = true;
  await assert.rejects(runSiteChecks(t.db, w.get, t.tell, night + 10 * HOUR), /mail down/);
  t.state.mailDown = false;
  await runSiteChecks(t.db, w.get, t.tell, night + 10 * HOUR + 15 * MIN);
  assert.equal(t.mail.length, 1);
  assert.match(t.mail[0].text, /no longer forwards/);
});

test("the Friday report goes out once, with real counts and the leads still waiting", async () => {
  const t = setup();
  const lead = (id: string, name: string, at: number, contacted = "No", channel?: string) => {
    const when = new Date(at).toISOString();
    t.sql.prepare("INSERT INTO leads (id,lead_code,full_name,phone,service_type,cbm,weight_kg,estimated_rate,contacted_status,consent,created_at,updated_at) VALUES (?,?,?,'09170000000','Sea Freight',1,1,0,?,1,?,?)").run(id, `L-${id}`, name, contacted, when, when);
    if (channel) t.sql.prepare("INSERT INTO inquiry_sources (record_type,record_id,channel,set_by,created_at,updated_at) VALUES ('lead',?,?,'auto',?,?)").run(id, channel, when, when);
  };
  lead("1", "Ana", FRIDAY - DAY, "No", "Google Search");
  lead("2", "Ben", FRIDAY - 2 * DAY, "Yes", "Facebook");
  lead("3", "TEST Em", FRIDAY - 2 * DAY);
  lead("4", "Cara", FRIDAY - 9 * DAY, "Yes");
  lead("5", "Today", FRIDAY - 30 * MIN, "Yes", "TikTok"); // Friday morning belongs to next week's report
  assert.equal(await runWeeklyReport(t.db, t.tell, FRIDAY - 15 * MIN), "not due");
  assert.equal(await runWeeklyReport(t.db, t.tell, FRIDAY - DAY), "not due");
  assert.equal(await runWeeklyReport(t.db, t.tell, FRIDAY), "sent");
  assert.equal(await runWeeklyReport(t.db, t.tell, FRIDAY + 15 * MIN), "done");
  assert.equal(t.mail.length, 1);
  assert.equal(t.mail[0].subject, "KargoDoor weekly report: 2 inquiries, Dec 18 to Dec 24");
  assert.match(t.mail[0].text, /2 this week, 1 the week before\./);
  assert.match(t.mail[0].text, /- Google Search: 1\n/);
  assert.match(t.mail[0].text, /Contact 1 lead nobody has contacted yet: Ana \(L-1\)\./);
  assert.doesNotMatch(t.mail[0].text, /TEST Em|TikTok|undefined|NaN/);
  assert.equal(await runWeeklyReport(t.db, t.tell, FRIDAY + 7 * DAY), "sent");
});

test("a report that could not be sent is tried again, six times at most", async () => {
  const t = setup();
  t.state.mailDown = true;
  for (let i = 0; i < 6; i++) await assert.rejects(runWeeklyReport(t.db, t.tell, FRIDAY + i * 15 * MIN), /mail down/);
  t.state.mailDown = false;
  assert.equal(await runWeeklyReport(t.db, t.tell, FRIDAY + 2 * HOUR), "done");
  assert.match(siteChecksSection(await readSiteChecks(t.db), await readWeeklyReportStatus(t.db)), /could not be sent/);
  t.sql.exec("UPDATE weekly_reports SET attempts=3");
  assert.equal(await runWeeklyReport(t.db, t.tell, FRIDAY + 2 * HOUR), "sent");
  assert.match(siteChecksSection(await readSiteChecks(t.db), await readWeeklyReportStatus(t.db)), /report: sent Dec 25/);
});

test("a report that was cut off halfway is tried again after 30 minutes", async () => {
  const t = setup();
  t.sql.prepare("INSERT INTO weekly_reports (week,state,updated_at) VALUES ('2026-12-25','sending',?)").run(new Date(FRIDAY).toISOString());
  assert.equal(await runWeeklyReport(t.db, t.tell, FRIDAY + 15 * MIN), "done");
  assert.equal(await runWeeklyReport(t.db, t.tell, FRIDAY + 45 * MIN), "sent");
  assert.equal(await runWeeklyReport(t.db, t.tell, FRIDAY + 2 * HOUR), "done");
});

test("team emails use Resend, then the Cloudflare sender, and fail loudly when both are down", async () => {
  const sent: { to: string; html: string }[] = [], routed: unknown[] = [];
  const down = async () => { throw new Error("resend down"); };
  const binding = { send: async (message: unknown) => { routed.push(message); } };
  (globalThis as { __kdEmailMessage?: unknown }).__kdEmailMessage = class { constructor(public from: string, public to: string, public raw: string) {} };
  await sendTeamEmail(async (message) => { sent.push(message); }, binding, "Report", ["A <b> & co", "Two"]);
  assert.equal(sent[0].to, "kargodoorph@gmail.com");
  assert.match(sent[0].html, /A &lt;b&gt; &amp; co\nTwo/);
  assert.equal(routed.length, 0);
  await sendTeamEmail(down, binding, "Report", ["One"]);
  assert.equal(routed.length, 1);
  await assert.rejects(sendTeamEmail(down, undefined, "Report", ["One"]), /LEAD_EMAIL/);
});

test("before the database update nothing runs and nothing breaks", async () => {
  const t = setup("0059"), w = website();
  assert.equal((await runSiteChecks(t.db, w.get, t.tell, NOON)).skipped, "no table");
  assert.equal(await runWeeklyReport(t.db, t.tell, FRIDAY), "no table");
  assert.match(siteChecksSection(await readSiteChecks(t.db)), /0060/);
  assert.equal(w.asked.length, 0);
});
