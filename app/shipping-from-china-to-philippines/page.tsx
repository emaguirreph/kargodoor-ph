import Link from "next/link";
import { PageHero, SiteShell } from "@/components/v5/chrome";
import { Scene } from "@/components/v5/art";
import { WarehouseMap, WhenVisible } from "@/components/v5/widgets";
import { stepIcons } from "@/components/v5/icons";
import { MessengerLink } from "@/components/messenger-link";
import { GuideFaq, GuideTable } from "@/components/v5/guide-parts";
import { airTotal, cbmOf, pesos, seaBulkRate, seaCbmRate, seaKiloRate, seaTotal, transferFee } from "@/lib/rate-examples";
import { pageMetadata } from "@/lib/seo";

export const metadata = pageMetadata(
  "Freight Forwarder China to Philippines: Rates & Time | KargoDoor PH",
  "Ship from China to the Philippines by sea in 3–5 weeks or air in 5–7 days. See our rates, what is included, example costs and China warehouse locations.",
  "/shipping-from-china-to-philippines",
);

const benefits = [
  {
    title: "SEA FREIGHT",
    body: "A practical option for larger, heavier, bulk, or less urgent shipments from China to the Philippines.",
  },
  {
    title: "AIR FREIGHT",
    body: "Faster shipping for smaller, lighter, or urgent cargo that needs to reach the Philippines sooner.",
  },
  {
    title: "ALL-IN SHIPPING",
    body: "KargoDoor coordinates international shipping, customs clearance, applicable taxes and duties, processing, and shipment handling.",
  },
];

const steps: Array<{ number: string; title: keyof typeof stepIcons; body: string }> = [
  {
    number: "01",
    title: "SOURCE",
    body: "Purchase products from your preferred supplier in China.",
  },
  {
    number: "02",
    title: "SHIP",
    body: "Send your cargo to the assigned KargoDoor warehouse using your unique Cargo Code.",
  },
  {
    number: "03",
    title: "RECEIVE",
    body: "KargoDoor manages the international shipment and notifies you once your cargo is ready in the Philippines.",
  },
];

const examples = [
  { what: "1 small box", size: "30 × 20 × 15 cm, 2 kg", cbm: cbmOf(30, 20, 15), kg: 2 },
  { what: "5 cartons", size: "50 × 40 × 30 cm each, 40 kg total", cbm: cbmOf(50, 40, 30, 5), kg: 40 },
  { what: "20 cartons", size: "60 × 50 × 50 cm each, 300 kg total", cbm: cbmOf(60, 50, 50, 20), kg: 300 },
];

const faq = [
  { q: "How much is shipping from China to the Philippines?", a: `Sea freight starts at ₱250 for a small box and ${seaCbmRate} per CBM for bigger cargo. Air freight starts at ₱500 per kg. Customs clearance, duties and taxes are included.` },
  { q: "How long does shipping take?", a: "About 3 to 5 weeks by sea and 5 to 7 days by air. Shipping schedules, customs, weather and holidays can change this." },
  { q: "Do I pay before or after my cargo arrives?", a: "You pay when your cargo reaches our Malabon warehouse, before we release it to you. There are no upfront fees." },
  { q: "Can you deliver to my address?", a: "Yes. Delivery is free for 2 CBM and up within 20 km of our Malabon warehouse. For other areas, we can arrange a courier or truck, and you pay the delivery fee." },
  { q: "Which items need checking first?", a: "Ask us before you buy batteries, liquids, chemicals, food, medicine, cosmetics or branded goods. Some need a permit and some cannot be shipped." },
];

const benefitScenes = ["sea", "air", "road"] as const;

export default function ShippingFromChinaToPhilippinesPage() {
  return (
    <SiteShell>
      <PageHero>
        <span className="pill"><i />SOURCE · SHIP · RECEIVE</span>
        <h1 id="china-ph-title">Shipping from China to the Philippines</h1>
        <p className="lead hi">
          KargoDoor PH helps businesses and individuals ship cargo from
          China to the Philippines by sea or air with a simple,
          coordinated process.
        </p>
        <p className="lead">
          Source from your preferred supplier, send your goods to the
          assigned KargoDoor warehouse, and let our team coordinate the
          international shipping, customs clearance, processing, and cargo
          handling.
        </p>
        <div className="ctas">
          <MessengerLink className="btn btn-green glow" target="_blank" rel="noopener noreferrer">
            GET A QUOTE <span className="arr">→</span>
          </MessengerLink>
          <Link className="btn btn-line" href="/rates-calculator">CALCULATOR</Link>
        </div>
      </PageHero>

      <section className="band" style={{ paddingTop: 40 }} aria-labelledby="shipping-options-title">
        <div className="wrap">
          <div className="head rv">
            <h2 id="shipping-options-title">China to Philippines Shipping Options</h2>
            <p className="lead">
              Choose the shipping method that best fits your cargo, budget, and
              timeline.
            </p>
          </div>
          <div className="grid g3 rv-g">
            {benefits.map((benefit, i) => (
              <article className="card svc" key={benefit.title}>
                <Scene kind={benefitScenes[i]} className={`scene ${benefitScenes[i]}`} />
                <div className="txt"><h3>{benefit.title}</h3><p>{benefit.body}</p></div>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="band tint" aria-labelledby="process-title">
        <div className="wrap">
          <div className="head rv">
            <h2 id="process-title">How Shipping from China to the Philippines Works</h2>
            <p className="lead">KargoDoor keeps the process simple: SOURCE · SHIP · RECEIVE.</p>
          </div>
          <WhenVisible className="hsteps">
            <span className="bar" />
            {steps.map((step) => (
              <article className="hstep" key={step.number}>
                <div className="c">{stepIcons[step.title]}<b>{step.number}</b></div>
                <h3>{step.title}</h3>
                <p>{step.body}</p>
              </article>
            ))}
          </WhenVisible>
          <p className="center" style={{ marginTop: 44 }}>
            <Link className="btn btn-blue" href="/how-it-works">VIEW THE FULL SHIPPING PROCESS <span className="arr">→</span></Link>
          </p>
        </div>
      </section>

      <section className="band" aria-labelledby="warehouse-title">
        <div className="wrap">
          <div className="head rv">
            <h2 id="warehouse-title">KargoDoor China Warehouse Network</h2>
            <p className="lead">
              Your supplier can send cargo to the warehouse assigned for your
              shipment.
            </p>
            <p className="muted">
              Available warehouse locations include Guangzhou, Yiwu, Shishi,
              Hong Kong, and Taiwan. KargoDoor will confirm the appropriate
              warehouse and provide your unique Cargo Code before your supplier
              ships.
            </p>
          </div>
          <WarehouseMap />
        </div>
      </section>

      <section className="band tint" aria-labelledby="rates-title">
        <div className="wrap">
          <div className="head rv">
            <h2 id="rates-title">China to Philippines Shipping Rates</h2>
            <p className="lead">
              Shipping cost depends on cargo size, weight, service type, and
              other shipment requirements. These are our starting rates.
            </p>
          </div>
          <GuideTable
            caption="Starting rates"
            head={["Cargo", "Rate", "Time"]}
            rows={[
              ["Sea, up to 0.01 CBM", "₱250", "3–5 weeks"],
              ["Sea, up to 0.05 CBM", "₱750", "3–5 weeks"],
              ["Sea, up to 0.125 CBM", "₱1,499", "3–5 weeks"],
              ["Sea, above 0.125 CBM", `${seaCbmRate} per CBM, minimum ₱1,700`, "3–5 weeks"],
              ["Sea, 3 CBM and up", `${seaBulkRate} per CBM`, "3–5 weeks"],
              ["Sea, heavy cargo", `${seaKiloRate} per kg, if higher than the price by size`, "3–5 weeks"],
              ["Air, ordinary goods", "₱500 per kg", "5–7 days"],
            ]}
          />
          <p className="gnote">
            Sea rates start here for low value goods such as clothes, bags and household items. Other goods can cost more.
            A {transferFee} transfer fee is added to each shipment. Final charges use the size and weight measured at the warehouse.
          </p>
          <GuideTable
            caption="Example shipments, estimated totals"
            head={["Cargo", "Size and weight", "Sea", "Air"]}
            rows={examples.map((e) => [e.what, e.size, <b key="s">{pesos(seaTotal(e.cbm, e.kg))}</b>, pesos(airTotal(e.cbm, e.kg))])}
          />
          <p className="center" style={{ marginTop: 32 }}>
            <Link className="btn btn-blue" href="/rates-calculator">CHECK SHIPPING RATES <span className="arr">→</span></Link>
          </p>
        </div>
      </section>

      <section className="band" aria-labelledby="included-title">
        <div className="wrap">
          <div className="head rv">
            <h2 id="included-title">What the rate includes</h2>
            <p className="lead">One rate from our China warehouse to Malabon. You pay when your cargo arrives, before release.</p>
          </div>
          <GuideTable
            caption="Included and not included"
            head={["Item", "Included?"]}
            rows={[
              ["International freight", "Yes"],
              ["Customs clearance, duties and taxes", "Yes"],
              ["Processing and handling", "Yes"],
              ["Your seller’s delivery to our China warehouse", "No, your seller charges this"],
              ["Delivery from Malabon to you", "Free for 2 CBM and up within 20 km. Otherwise by courier or truck, at your cost"],
            ]}
          />
        </div>
      </section>

      <section className="band tint" aria-labelledby="ship-faq-title">
        <div className="wrap">
          <div className="head rv"><h2 id="ship-faq-title">Common questions</h2></div>
          <GuideFaq items={faq} />
          <p className="gnote">
            More help:{" "}
            <Link href="/small-package-shipping-china-to-philippines">Small packages</Link>{" · "}
            <Link href="/insights/door-to-door-cargo-china-to-philippines">Door to door delivery</Link>{" · "}
            <Link href="/insights/china-to-philippines-shipping-time">Shipping time</Link>{" · "}
            <Link href="/insights/paano-i-compute-ang-cbm">How to compute CBM</Link>{" · "}
            <Link href="/insights/paano-mag-order-sa-1688-ipadala-sa-pilipinas">1688 to Philippines</Link>{" · "}
            <Link href="/faq">All FAQs</Link>
          </p>
        </div>
      </section>

      <section className="band" aria-labelledby="ready-title">
        <div className="wrap">
          <div className="cta rv">
            <h2 id="ready-title">READY TO SHIP FROM CHINA?</h2>
            <p>Tell us about your cargo and we’ll help you get started.</p>
            <MessengerLink className="btn btn-green glow" target="_blank" rel="noopener noreferrer">
              GET A QUOTE <span className="arr">→</span>
            </MessengerLink>
          </div>
        </div>
      </section>
    </SiteShell>
  );
}
