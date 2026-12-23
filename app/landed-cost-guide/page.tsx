import { SiteShell } from "@/components/v5/chrome";
import { GuideForm } from "@/components/v5/guide-form";
import { each, example } from "@/lib/landed-cost-guide";
import { pesos } from "@/lib/rate-examples";
import { pageMetadata } from "@/lib/seo";

export const metadata = pageMetadata(
  "Free Landed Cost Guide for China Imports | KargoDoor PH",
  "Know your real cost per piece before you buy from China. Free guide with our sea and air rates by type of goods, a worked example, and items we cannot ship.",
  "/landed-cost-guide",
);

const inside = [
  "Our sea and air rates by type of goods",
  "A worked example, sea against air",
  "How to set a selling price that keeps your profit",
  "A worksheet for your own order",
  "Items we cannot ship, and items to ask about first",
];

export default function LandedCostGuidePage() {
  return (
    <SiteShell>
      <section className="band lcg-offer" aria-labelledby="guide-title">
        <div className="wrap sourcing-split">
          <div className="stack">
            <h1 id="guide-title">Know your real cost before you buy from China</h1>
            <p className="lead">
              A {pesos(example.price)} bag can cost {each(example.seaEach)} by the time it reaches Malabon by sea, or {each(example.airEach)} by air.
              This free 3-page guide shows you how to compute it for your own order.
            </p>
            <ul className="lcg-inside">{inside.map((item) => <li key={item}>{item}</li>)}</ul>
            <img className="lcg-preview" src="/assets/guides/landed-cost-guide-preview.webp" alt="The three pages of the Landed Cost Guide" width="1200" height="557" />
          </div>
          <GuideForm />
        </div>
      </section>
    </SiteShell>
  );
}
