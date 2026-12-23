// Saves the Landed Cost Guide page as the PDF people download, plus the preview picture on the offer page.
// Usage: node scripts/build-landed-cost-pdf.mjs http://127.0.0.1:3000   (a running copy of this website)
// Needs Playwright (with Chromium), pdftoppm and ImageMagick; none of them is a dependency of the website.
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
const { chromium } = createRequire(import.meta.url)("playwright");
const base = process.argv[2] ?? "http://127.0.0.1:3000";
const pdf = "public/assets/guides/kargodoor-landed-cost-guide.pdf";
const browser = await chromium.launch();
const page = await browser.newPage({ colorScheme: "light" });
await page.goto(`${base}/landed-cost-guide/read`, { waitUntil: "load" });
await page.evaluate(() => document.fonts.ready);
await page.pdf({ path: pdf, preferCSSPageSize: true, printBackground: true });
await browser.close();
const dir = mkdtempSync(join(tmpdir(), "guide-"));
execFileSync("pdftoppm", ["-r", "80", "-png", pdf, join(dir, "p")]);
execFileSync("convert", [...[1, 2, 3].map((n) => join(dir, `p-${n}.png`)), "-bordercolor", "#dce5f2", "-border", "2", "-background", "none", "-splice", "20x0", "+append", "-chop", "20x0", "-resize", "1200x", "-quality", "82", "public/assets/guides/landed-cost-guide-preview.webp"]);
console.log(execFileSync("pdfinfo", [pdf], { encoding: "utf8" }).match(/Pages:.*/)[0]);
