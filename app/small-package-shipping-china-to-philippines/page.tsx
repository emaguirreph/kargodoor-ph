import Link from "next/link";
import { PageHero, SiteShell } from "@/components/v5/chrome";
import { GuideCta, GuideFaq, GuideTable } from "@/components/v5/guide-parts";
import { MessengerLink } from "@/components/messenger-link";
import { airTotal, cbmOf, pesos, seaKiloRate, seaTotal, transferFee } from "@/lib/rate-examples";
import { pageMetadata } from "@/lib/seo";

export const metadata = pageMetadata(
  "Small Package Shipping China to Philippines, from ₱250 | KargoDoor PH",
  "Ship one small box from China to the Philippines. Sea freight starts at ₱250, with customs, duties and taxes included. See prices by box size and real examples.",
  "/small-package-shipping-china-to-philippines",
);

const sizes = [
  { name: "KD Mini", limit: "Up to 0.01 CBM", box: [20, 20, 20], from: "₱250" },
  { name: "KD Lite", limit: "Above 0.01 to 0.05 CBM", box: [35, 35, 35], from: "₱750" },
  { name: "KD Plus", limit: "Above 0.05 to 0.125 CBM", box: [50, 50, 50], from: "₱1,499" },
] as const;

const examples = [
  { what: "Small box, 2 kg", box: [30, 20, 15], kg: 2 },
  { what: "Medium box, 5 kg", box: [40, 30, 30], kg: 5 },
  { what: "Big box, 12 kg", box: [60, 40, 40], kg: 12 },
] as const;

const boxText = (box: readonly number[]) => `${box.join(" × ")} cm`;
const cbm = (box: readonly [number, number, number]) => cbmOf(box[0], box[1], box[2]);

const faq = [
  { q: "Can I ship just one small box?", a: "Yes. One box is fine. Sea freight for a box up to 0.01 CBM starts at ₱250." },
  { q: "Do I pay before or after my cargo arrives?", a: "You pay when your cargo reaches our Malabon warehouse, before we release it to you. There are no upfront fees." },
  { q: "Magkano kung maliit lang ang package?", a: `Sa sea freight, starts at ₱250 kung hanggang 0.01 CBM ang box, o halos 20 × 20 × 20 cm. May ${transferFee} transfer fee na kasama na sa estimate ng calculator.` },
  { q: "My box is small but heavy. Is the price the same?", a: `Not always. Heavy cargo is also priced by weight, from ${seaKiloRate} per kg, and the higher price applies. The calculator checks both for you.` },
  { q: "How long does it take?", a: "Sea freight takes about 3 to 5 weeks. Air freight takes about 5 to 7 days. Customs, weather and holidays can change this." },
  { q: "Where do I get my package?", a: "Pick it up at our Malabon warehouse, or book a courier such as Lalamove to bring it to you. Small packages are not part of free delivery, which starts at 2 CBM within 20 km of Malabon." },
];

export default function SmallPackagePage() {
  return (
    <SiteShell>
      <PageHero>
        <span className="pill"><i />SMALL PACKAGES</span>
        <h1>Small Package Shipping from China to the Philippines</h1>
        <p className="lead hi">One small box is enough. Sea freight starts at ₱250.</p>
        <p className="lead">
          The rate covers freight, customs clearance, duties and taxes to Malabon.
          You pay when your cargo arrives.
        </p>
        <div className="ctas">
          <Link className="btn btn-green glow" href="/rates-calculator">CHECK MY BOX SIZE <span className="arr">→</span></Link>
          <MessengerLink className="btn btn-line" target="_blank" rel="noopener noreferrer">MESSAGE US</MessengerLink>
        </div>
      </PageHero>

      <section className="band" style={{ paddingTop: 40 }} aria-labelledby="size-title">
        <div className="wrap">
          <div className="head rv">
            <h2 id="size-title">Price by box size</h2>
            <p className="lead">Measure the outside of the box, not the product inside it.</p>
          </div>
          <GuideTable
            caption="Sea freight for small packages"
            head={["Size", "About this big", "Starts at", "Estimated total"]}
            rows={sizes.map((s) => [
              <>{s.name}<br /><small>{s.limit}</small></>,
              boxText(s.box),
              s.from,
              <b key="t">{pesos(seaTotal(cbm(s.box), 1))}</b>,
            ])}
          />
          <p className="gnote">
            The estimated total adds a {transferFee} transfer fee. Phones, laptops, tablets and their parts are priced separately.
            The final price uses the size and weight measured at our China warehouse.
          </p>
        </div>
      </section>

      <section className="band tint" aria-labelledby="example-title">
        <div className="wrap">
          <div className="head rv">
            <h2 id="example-title">Sea or air? Three examples</h2>
            <p className="lead">Sea is cheaper for almost every box. Choose air when you need it within days.</p>
          </div>
          <GuideTable
            caption="Estimated totals for ordinary, low value goods"
            head={["Box", "Size", "Sea, 3–5 weeks", "Air, 5–7 days"]}
            rows={examples.map((e) => [
              e.what,
              boxText(e.box),
              <b key="s">{pesos(seaTotal(cbm(e.box), e.kg))}</b>,
              pesos(airTotal(cbm(e.box), e.kg)),
            ])}
          />
          <p className="gnote">
            Air uses the actual weight or the volume weight, whichever is higher, rounded up to a full kilo.
            Liquids, food, electronics and medicine cost more by air. <Link href="/rates-calculator">Try your own box in the calculator</Link>.
          </p>
        </div>
      </section>

      <section className="band" aria-labelledby="start-title">
        <div className="wrap">
          <div className="head rv">
            <h2 id="start-title">How to send your first box</h2>
          </div>
          <ol className="allin">
            <li>1. Send us the item, box size and weight</li>
            <li>2. Get your warehouse address and Cargo Code</li>
            <li>3. Your seller puts the code on the box and ships it</li>
            <li>4. We ship it and tell you when it reaches Malabon</li>
            <li>5. Pay, then pick up or book a courier</li>
          </ol>
          <p className="gnote">
            Ask us first about batteries, liquids, chemicals, food, medicine, cosmetics and branded goods. Some need a permit and some cannot be shipped.
            Ordering from 1688? Read <Link href="/insights/paano-mag-order-sa-1688-ipadala-sa-pilipinas">how to order and ship from 1688</Link>.
          </p>
        </div>
      </section>

      <section className="band tint" aria-labelledby="small-faq-title">
        <div className="wrap">
          <div className="head rv"><h2 id="small-faq-title">Common questions</h2></div>
          <GuideFaq items={faq} />
        </div>
      </section>

      <GuideCta title="Have a small box to ship?" body="Send us a photo of the item with its size and weight. We will tell you the price and where your seller should send it." />
    </SiteShell>
  );
}
