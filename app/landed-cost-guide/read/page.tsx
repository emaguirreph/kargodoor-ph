import type { Metadata } from "next";
import { SiteShell } from "@/components/v5/chrome";
import { GuideCta } from "@/components/v5/guide-parts";
import { LandedCostGuide } from "@/components/v5/landed-cost-guide";
import { GUIDE_PDF } from "@/lib/landed-cost-guide";

// People reach this page after the form or from their email, so it stays out of Google.
export const metadata: Metadata = { title: "Landed Cost Guide | KargoDoor PH", robots: { index: false, follow: true } };

export default function LandedCostGuideReadPage() {
  return (
    <SiteShell className="lcg-main">
      <h1 className="sr-only">Landed Cost Guide</h1>
      <div className="lcg-save"><a className="btn btn-outline" href={GUIDE_PDF} download>SAVE THE PDF</a></div>
      <LandedCostGuide />
      <GuideCta title="Need the shipping cost for your order?" body="Send us a photo of the item with its box size and weight." />
    </SiteShell>
  );
}
