import { GuideTable } from "@/components/v5/guide-parts";
import { airVolumetricFactor, seaBulkMinimumCbm } from "@/lib/admin/quotation-pricing";
import { ASK_FIRST, PROHIBITED } from "@/lib/leads/lead-emails";
import { airRows, each, example as x, ratesDate, seaRows } from "@/lib/landed-cost-guide";
import { pesos, transferFee } from "@/lib/rate-examples";

const blanks = [
  "Product price × pieces", "Seller's delivery to the China warehouse", "Shipping to the Philippines (all-in)",
  "Delivery from Malabon to you", "TOTAL", "Good pieces you can sell", "LANDED COST PER PIECE (total ÷ pieces)",
];

/** The guide itself. The same markup is the web page and, through the print styles, the 3-page PDF. */
export function LandedCostGuide() {
  return (
    <article className="lcg">
      <div className="lcg-page">
        <header className="lcg-head">
          <img src="/assets/kargodoor-logo-tagline-transparent.webp" alt="KargoDoor PH" width="480" height="158" />
          <p>Rates from {ratesDate}</p>
        </header>
        <h2 className="lcg-title">Landed Cost Guide</h2>
        <p className="lcg-sub">Your real cost per piece, before you buy from China.</p>

        <section>
          <h3>1. The formula</h3>
          <p className="lcg-formula"><b>Product price + seller&rsquo;s delivery in China + shipping to PH + delivery to you</b> <span>÷ pieces you can sell</span></p>
          <p>Our shipping rate already includes freight, customs clearance, duties and taxes to Malabon. With another forwarder, ask what is not included.</p>
        </section>

        <section>
          <h3>2. Example: {x.pieces} bags, by sea and by air</h3>
          <GuideTable
            caption={`2 cartons of 50 × 40 × 40 cm (${x.cbm} CBM), ${x.kg} kg in total`}
            head={["Cost", "Sea, 3–5 weeks", "Air, 5–7 days"]}
            rows={[
              [`${x.pieces} bags × ${pesos(x.price)}`, pesos(x.goods), pesos(x.goods)],
              ["Seller’s delivery in China", pesos(x.chinaDelivery), pesos(x.chinaDelivery)],
              ["Shipping to Malabon, all-in", pesos(x.sea), pesos(x.air)],
              ["Total", pesos(x.seaAll), pesos(x.airAll)],
              ["Landed cost per bag", <b key="s">{each(x.seaEach)}</b>, <b key="a">{each(x.airEach)}</b>],
            ]}
          />
          <p>The {pesos(x.price)} bag really costs {each(x.seaEach)} by sea. The bag price and seller&rsquo;s delivery are examples only. Pick-up in Malabon, so no local delivery is added.</p>
        </section>

        <section>
          <h3>3. Set your selling price</h3>
          <p className="lcg-formula"><b>Landed cost ÷ (1 − selling fees − profit you want)</b></p>
          <p>If selling fees are {x.feePercent}% and you want {x.profitPercent}% profit: {each(x.seaEach)} ÷ 0.65 = <b>{pesos(x.sellAt)}</b> per bag. Use the real fees of your shop or platform.</p>
        </section>
      </div>

      <div className="lcg-page">
        <section>
          <h3>4. Sea freight rates</h3>
          <p><b>CBM = length × width × height in cm ÷ 1,000,000</b>, times the number of boxes. Measure the outside of the box.</p>
          <p>Small boxes: <b>₱250</b> up to 0.01 CBM, <b>₱750</b> up to 0.05, <b>₱1,499</b> up to 0.125. Bigger than that, use this table. The minimum is ₱1,700.</p>
          <div className="lcg-sea"><GuideTable
            caption="KargoDoor sea freight, starts at"
            head={["Type of goods", "Per CBM", `${seaBulkMinimumCbm}+ CBM`, "Heavy, per kg"]}
            rows={seaRows.map((row) => [<>{row.name}<br /><small>{row.items}</small></>, row.perCbm, row.bulk, row.perKg])}
          /></div>
          <p>Heavy cargo is above 425 kg per CBM. We compute it both ways and the higher price applies. Gadgets have no small-box price.</p>
        </section>

        <section>
          <h3>5. Air freight rates</h3>
          <GuideTable caption="KargoDoor air freight, starts at" head={["Item", "Rate"]} rows={airRows.map((row) => [...row])} />
          <p>We use the actual weight or CBM × {airVolumetricFactor}, whichever is higher, rounded up to a full kilo.</p>
        </section>
      </div>

      <div className="lcg-page">
        <section className="lcg-two">
          <div className="lcg-no"><h3>We cannot accept</h3><ul>{PROHIBITED.map((item) => <li key={item}>{item}</li>)}</ul></div>
          <div className="lcg-ask"><h3>Ask us before you buy</h3><ul>{ASK_FIRST.map((item) => <li key={item}>{item}</li>)}<li>Branded goods</li></ul></div>
        </section>

        <section>
          <h3>6. Worksheet for your order</h3>
          <dl className="lcg-blank">{blanks.map((label) => <div key={label}><dt>{label}</dt><dd aria-label="Blank to fill in" /></div>)}</dl>
        </section>

        <footer className="lcg-foot">
          <p><b>Send us your item photo, box size and weight. We will give you the shipping cost for your worksheet.</b></p>
          <p>WhatsApp 0919 932 3077 · Messenger: KargoDoorPH · kargodoorph.com</p>
          <p>Add a {transferFee} transfer fee per shipment. It is already in the example. The final price uses the size and weight measured at our China warehouse. You pay when your cargo reaches Malabon, before release.</p>
        </footer>
      </div>
    </article>
  );
}
