"use client";

import { useEffect, useState } from "react";
import { SiteShell, PageHero } from "@/components/v5/chrome";
import { SizeCube, TierGrid, sizeText, tiers, type TierId } from "@/components/v5/sizes";
import { MessengerLink } from "@/components/messenger-link";
import { ShippingCalculator } from "@/components/v5/shipping-calculator";

type Prefill = { service?: "sea" | "air"; item?: string; cbm?: string; weight?: string };

export default function RatesCalculatorPage() {
  const [size, setSize] = useState<TierId | "you">("mini");
  const [yourCbm, setYourCbm] = useState<number | null>(null);
  const [prefill, setPrefill] = useState<Prefill | undefined>(undefined);

  // The home page's quick calculator and tier cards link here with their values in the URL.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const timer = window.setTimeout(() => {
      const picked = tiers.find((tier) => tier.id === params.get("size"));
      if (picked?.cbm) setSize(picked.id);
      const next: Prefill = {
        service: params.get("service") === "air" ? "air" : "sea",
        item: (params.get("item") ?? "").slice(0, 120),
        cbm: params.get("cbm") ?? "",
        weight: params.get("weight") ?? "",
      };
      if (next.item || next.cbm || next.weight || next.service === "air") setPrefill(next);
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  const sized = tiers.filter((tier) => tier.cbm !== null);
  const pickedTier = sized.find((tier) => tier.id === size);
  const cubeCbm = size === "you" && yourCbm ? Math.min(yourCbm, 1) : pickedTier?.cbm ?? 0.01;

  return (
    <SiteShell>
      <PageHero>
        <h1>RATES &amp; CALCULATOR</h1>
        <p className="lead hi">Know your estimated shipping cost before you ship.</p>
        <p className="lead">
          Choose your shipping service and enter your cargo details to get an
          estimated rate.
        </p>
      </PageHero>

      <section className="band" style={{ paddingTop: 30 }}>
        <div className="wrap">
          <div className="head" style={{ marginBottom: 24 }}>
            <h2 style={{ fontSize: "clamp(1.4rem,2.6vw,1.9rem)" }}>CHOOSE YOUR SHIPPING METHOD</h2>
          </div>

          <ShippingCalculator
            leadGate
            bookHref="/customer/book"
            prefill={prefill}
            onCbm={(value) => { setYourCbm(value); setSize("you"); }}
          />

          <aside className="disc">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" /><path d="m9 12 2 2 4-4" /></svg>
            <div>
              <p>
                Disclaimer: The calculated shipping fee is an estimate only
                and is provided for reference. Final shipping charges are
                subject to actual weight, dimensions, CBM, cargo type,
                density, warehouse measurement, and other applicable
                shipping requirements.
              </p>
              <p>
                Air Freight charges are based on the higher of Actual Weight
                (kg) or Volumetric Weight (CBM × 167 kg). Billable weight is
                rounded up to the next whole kilogram.
              </p>
              <p>
                Sea Freight remains subject to the applicable CBM,
                minimum-charge, and density-threshold rules.
              </p>
            </div>
          </aside>
        </div>
      </section>

      <section className="band tint" id="guide" aria-label="Sea and air freight rate guides">
        <div className="wrap">
          <div className="head rv">
            <h2>Sea Freight</h2>
            <p className="lead">Our promotional Sea Freight package rates are:</p>
          </div>

          <div className="explore rv">
            <div className="cubewrap">
              <SizeCube cbm={cubeCbm} />
              <p className="cap">1 CBM = 1 m × 1 m × 1 m</p>
            </div>
            <div className="xinfo">
              <div className="xbtns">
                {sized.map((tier) => (
                  <button type="button" key={tier.id} aria-pressed={size === tier.id} onClick={() => setSize(tier.id)}>
                    <b>{tier.name}</b>
                    <span>{tier.range.split(" · ")[0]}</span>
                  </button>
                ))}
                {yourCbm !== null && (
                  <button type="button" className="you" aria-pressed={size === "you"} onClick={() => setSize("you")}>
                    <b>{yourCbm} CBM</b>
                    <span>CBM (CUBIC METER)</span>
                  </button>
                )}
              </div>
              <div className="xread">
                <div>
                  <div className="k">{size === "you" ? "CBM (CUBIC METER)" : pickedTier?.name.toUpperCase()}</div>
                  {size !== "you" && pickedTier?.from && <div className="from">{pickedTier.from}</div>}
                  <div className="big">
                    {size === "you" ? `${yourCbm} CBM` : <>{pickedTier?.price}{pickedTier?.unit && <small>{pickedTier.unit}</small>}</>}
                  </div>
                </div>
                <div className="dm">{sizeText(cubeCbm)}</div>
              </div>
              <p style={{ color: "var(--muted)", fontSize: ".9rem" }}>
                Final CBM is based on verified warehouse measurements and may differ from your estimate.
              </p>
            </div>
          </div>

          <div style={{ marginTop: 24 }}>
            <TierGrid selected={size} onPick={(id) => { if (id !== "max") setSize(id); }} />
          </div>

          <div className="airc rv">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true" className="planef"><path d="M2 14l20-7-6 13-4-5-5 3 1-5z" /></svg>
            <div className="stack">
              <h2 style={{ fontSize: "clamp(1.5rem,3vw,2rem)" }}>Air Freight</h2>
              <span className="from">Starts at</span>
              <span className="big">₱500</span>
              <p>Air Freight starts at <b>₱500 per kilogram</b>.</p>
              <p>Charges are based on whichever is higher: <b>Actual Weight or Volumetric Weight</b>.</p>
              <span className="formula">Volumetric Weight (kg) = Length (cm) × Width (cm) × Height (cm) ÷ 6,000</span>
            </div>
          </div>

          <div className="fcl rv">
            <svg viewBox="0 0 64 40" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round" aria-hidden="true" className="cont"><rect x="3" y="5" width="58" height="30" rx="2" /><path d="M13 9v22M23 9v22M33 9v22M43 9v22M53 9v22" /></svg>
            <div className="stack">
              <h2 style={{ fontSize: "clamp(1.5rem,3vw,2rem)" }}>Full Container Load</h2>
              <p>Please contact KargoDoor PH.</p>
            </div>
            <MessengerLink className="btn btn-green" target="_blank" rel="noopener noreferrer" analyticsEvent="generate_lead">
              GET A QUOTE <span className="arr">→</span>
            </MessengerLink>
          </div>
        </div>
      </section>

    </SiteShell>
  );
}
