// The website checks its own pages, a few per cron run (Em, 2026-12-23).
// It asks the same questions Google does: does the page open, and is it allowed in search results?
// It calls the website directly inside Cloudflare, so it can't see a domain or Cloudflare outage.
// No Next.js imports, so it can be tested with node:sqlite.
import type { D1Database } from "@cloudflare/workers-types";
import { siteUrl } from "@/lib/seo";

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
/** The Workers free plan allows 50 requests and database calls per run, shared with the other cron jobs. */
const PER_RUN = 4;
const RECHECK = 12 * HOUR, RETRY = 10 * MINUTE, REFRESH = DAY, FORGET = 3 * DAY;
/** One failure can be a blip. Two in a row is a problem. */
const CONFIRMED = 2;
const FORWARDED = ["https://www.kargodoorph.com/", "https://kargodoor-ph.em-aguirreph.workers.dev/"];
const SITEMAP = `${siteUrl}/sitemap.xml`;

export type SiteFetch = (url: string) => Promise<Response>;
export type TellTeam = (subject: string, lines: string[]) => Promise<void>;
type Kind = "page" | "link" | "redirect";
export type SiteCheck = { url: string; kind: Kind; found_on: string | null; checked_at: string | null; problem: string | null; fails: number; failed_since: string | null; alerted_at: string | null };

export const missingCheckTable = (error: unknown) => /no such table/i.test(String((error as Error)?.message ?? error));
const iso = (ms: number) => new Date(ms).toISOString();
const text = (value: string) => value.replace(/&amp;/g, "&").trim();
const attribute = (tag: string, name: string) => text(new RegExp(`\\s${name}=["']([^"']*)["']`, "i").exec(tag)?.[1] ?? "");
const tags = (html: string, name: string) => html.match(new RegExp(`<${name}\\s[^>]*>`, "gi")) ?? [];

/** What is wrong with a page that should be on Google, or null. */
export function pageProblem(url: string, response: Pick<Response, "status" | "headers">, html: string): string | null {
  if (response.status !== 200) return `The page does not open (code ${response.status}).`;
  const robots = tags(html, "meta").filter((tag) => /^(robots|googlebot)$/i.test(attribute(tag, "name"))).map((tag) => attribute(tag, "content")).join(",");
  if (/(^|[\s,:])(noindex|none)\b(?!:)/i.test(`${robots},${response.headers.get("x-robots-tag") ?? ""}`.replace(/max-[a-z-]+:\s*[\w-]+/gi, ""))) return "The page tells Google not to show it.";
  if (!/<title[^>]*>\s*[^<\s]/i.test(html)) return "The page has no title.";
  const canonical = tags(html, "link").filter((tag) => attribute(tag, "rel").toLowerCase() === "canonical").map((tag) => attribute(tag, "href"))[0];
  if (!canonical) return "The page does not tell Google its main address.";
  const same = (value: string) => { try { return new URL(value, siteUrl).href.replace(/\/$/, ""); } catch { return value; } };
  if (same(canonical) !== same(url)) return `The page points Google to another address: ${canonical}`;
  return null;
}

/** Our own public pages linked from this page. Admin, customer accounts and files are left out. */
export function pageLinks(url: string, html: string): string[] {
  const found = new Set<string>();
  for (const tag of tags(html, "a")) {
    const href = attribute(tag, "href");
    if (!href || href.startsWith("#")) continue;
    let link: URL;
    try { link = new URL(href, url); } catch { continue; }
    if (link.origin !== siteUrl || /^\/(admin|api|customer|cdn-cgi|_next)(\/|$)/.test(link.pathname) || /\.[a-z0-9]{2,5}$/i.test(link.pathname)) continue;
    found.add(`${siteUrl}${link.pathname}`);
  }
  return [...found];
}

const saveSeen = (db: D1Database, urls: string[], kind: Kind, foundOn: string | null, now: number) => {
  // One statement for the whole list. A page in the sitemap stays a page when it is also linked.
  const change = kind === "link" ? "seen_at=excluded.seen_at, found_on=COALESCE(site_checks.found_on,excluded.found_on)" : "seen_at=excluded.seen_at, kind=excluded.kind";
  return db.prepare(`INSERT INTO site_checks (url,kind,found_on,seen_at) SELECT value,?,?,? FROM json_each(?) WHERE true ON CONFLICT(url) DO UPDATE SET ${change}`)
    .bind(kind, foundOn, iso(now), JSON.stringify(urls)).run();
};

async function check(get: SiteFetch, row: SiteCheck): Promise<{ problem: string | null; links?: string[]; found?: string[] }> {
  try {
    const response = await get(row.url);
    if (row.kind === "redirect") {
      const target = response.headers.get("location") ?? "";
      return { problem: response.status === 301 && target.startsWith(`${siteUrl}/`) ? null : "This copy of the website no longer forwards to kargodoorph.com." };
    }
    if (row.kind === "link") return { problem: response.status < 400 ? null : `The link does not open (code ${response.status}).` };
    const body = await response.text();
    if (row.url === SITEMAP) {
      const found = [...body.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => text(match[1])).filter((url) => url.startsWith(`${siteUrl}/`));
      return response.status === 200 && found.length ? { problem: null, found } : { problem: `Google's list of pages (sitemap) is broken or empty (code ${response.status}).` };
    }
    const problem = pageProblem(row.url, response, body);
    return { problem, links: response.status === 200 ? pageLinks(row.url, body) : undefined };
  } catch (error) {
    return { problem: `The address could not be reached (${(error instanceof Error ? error.message : String(error)).slice(0, 120)}).` };
  }
}

export async function runSiteChecks(db: D1Database, get: SiteFetch, tell: TellTeam, now = Date.now()): Promise<{ checked: number; problems: number; alerted: number; skipped?: string }> {
  const result = { checked: 0, problems: 0, alerted: 0 };
  let due: SiteCheck[];
  try {
    const known = await db.prepare("SELECT seen_at FROM site_checks WHERE url=?").bind(SITEMAP).first<{ seen_at: string }>();
    if (!known || known.seen_at < iso(now - REFRESH)) {
      await saveSeen(db, [SITEMAP], "page", null, now);
      await saveSeen(db, FORWARDED, "redirect", null, now);
      await db.prepare("DELETE FROM site_checks WHERE seen_at<?").bind(iso(now - FORGET)).run();
    }
    // New addresses first, then failures waiting for a second look, then the oldest.
    due = (await db.prepare("SELECT * FROM site_checks WHERE checked_at IS NULL OR checked_at<? OR (fails>0 AND checked_at<?) ORDER BY url=? AND checked_at IS NULL DESC, checked_at IS NOT NULL, fails=0, checked_at LIMIT ?")
      .bind(iso(now - RECHECK), iso(now - RETRY), SITEMAP, PER_RUN).all<SiteCheck>()).results;
  } catch (error) {
    if (missingCheckTable(error)) return { ...result, skipped: "no table" };
    throw error;
  }
  for (const [row, outcome] of await Promise.all(due.map(async (item) => [item, await check(get, item)] as const))) {
    result.checked++;
    if (outcome.problem) result.problems++;
    if (outcome.found) await saveSeen(db, outcome.found, "page", null, now);
    if (outcome.links?.length) await saveSeen(db, outcome.links, "link", row.url, now);
    await db.prepare("UPDATE site_checks SET checked_at=?, problem=?, fails=CASE WHEN ? IS NULL THEN 0 ELSE fails+1 END, failed_since=CASE WHEN ? IS NULL THEN NULL ELSE COALESCE(failed_since,?) END WHERE url=?")
      .bind(iso(now), outcome.problem, outcome.problem, outcome.problem, iso(now), row.url).run();
  }
  result.alerted = await alertTeam(db, tell, now);
  return result;
}

/** At most one alert email a day, 8 AM to 8 PM Manila, and each problem is announced once. */
async function alertTeam(db: D1Database, tell: TellTeam, now: number): Promise<number> {
  const hour = new Date(now + 8 * HOUR).getUTCHours();
  if (hour < 8 || hour >= 20) return 0;
  const rows = (await db.prepare("SELECT * FROM site_checks WHERE fails>=? AND (alerted_at IS NULL OR alerted_at<failed_since) AND NOT EXISTS (SELECT 1 FROM site_checks WHERE alerted_at>?) ORDER BY kind DESC, url")
    .bind(CONFIRMED, iso(now - DAY)).all<SiteCheck>()).results;
  if (!rows.length) return 0;
  await tell(rows.length === 1 ? "Website problem on kargodoorph.com" : `${rows.length} website problems on kargodoorph.com`, [
    "The automatic website check found a problem twice in a row.", "",
    ...rows.flatMap((row) => [row.url, `  ${row.problem}`, ...(row.found_on && row.kind === "link" ? [`  Linked from: ${row.found_on}`] : []), ""]),
    "Send this email to Claude in the KargoDoor project to have it fixed.",
    "See all checks: https://kargodoorph.com/admin/inquiry-sources",
  ]);
  await db.prepare("UPDATE site_checks SET alerted_at=? WHERE url IN (SELECT value FROM json_each(?))").bind(iso(now), JSON.stringify(rows.map((row) => row.url))).run();
  return rows.length;
}

export type SiteCheckSummary = { ready: boolean; total: number; waiting: number; lastChecked: string | null; problems: SiteCheck[] };
export async function readSiteChecks(db: D1Database): Promise<SiteCheckSummary> {
  try {
    const counts = await db.prepare("SELECT COUNT(*) AS total, COALESCE(SUM(checked_at IS NULL),0) AS waiting, MAX(checked_at) AS last FROM site_checks").first<{ total: number; waiting: number; last: string | null }>();
    const problems = (await db.prepare("SELECT * FROM site_checks WHERE fails>=? ORDER BY failed_since").bind(CONFIRMED).all<SiteCheck>()).results;
    return { ready: true, total: Number(counts?.total ?? 0), waiting: Number(counts?.waiting ?? 0), lastChecked: counts?.last ?? null, problems };
  } catch (error) {
    if (!missingCheckTable(error)) throw error;
    return { ready: false, total: 0, waiting: 0, lastChecked: null, problems: [] };
  }
}
