import Link from "next/link";
import { PageHero, SiteShell } from "@/components/v5/chrome";
import { SourcingForm } from "@/components/v5/sourcing-form";
import { MessengerLink } from "@/components/messenger-link";
import { pageMetadata } from "@/lib/seo";

export const metadata = pageMetadata(
  "China Sourcing: Toys, Brand Merch & Corporate Gifts | KargoDoor PH",
  "Find products in China, make custom brand merch and corporate gifts, and ship them to the Philippines with one team. Contact KargoDoor PH for a sourcing quote.",
  "/sourcing",
);

const svg = (d: string) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
);

const capabilities = [
  { title: "Product Sourcing", body: "Tell us what you want to sell. Our China team finds suppliers and factories and sends you options to compare.", icon: svg("M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM21 21l-5-5") },
  { title: "Toys & Gift Items", body: "Trendy toys, gift items and gift boxes for resellers, online sellers and stores.", icon: svg("M4 11h16v10H4zM2 7h20v4H2zM12 7v14M12 7c-2-4-6-4-6-1.5S10 7 12 7zM12 7c2-4 6-4 6-1.5S14 7 12 7z") },
  { title: "Brand Merch & SWAG", body: "Items printed with your logo: shirts, bags, tumblers, stickers, labels and more.", icon: svg("M8 3l-5 3 2 5 3-1v11h8V10l3 1 2-5-5-3a4 4 0 0 1-8 0z") },
  { title: "Corporate Gifts", body: "Gifts for clients, employees and events, with custom packaging that carries your brand.", icon: svg("M3 7h18v13H3zM8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M3 13h18") },
  { title: "Design Support", body: "Packaging design, product design and 3D mockups, so you can see it before it is made.", icon: svg("M12 19l7-7 3 3-7 7zM18 13l-1.5-7.5L2 2l3.5 14.5L13 18zM2 2l7.6 7.6M11 13a2 2 0 1 0 0-4 2 2 0 0 0 0 4z") },
  { title: "Quality Checks", body: "We check your goods in China and send photos and videos before they ship.", icon: svg("M9 11l3 3 8-8M20 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11") },
];

const steps = ["Tell us what you need", "Get options & a quote", "Design & sample", "Production", "Quality check", "Ship to PH with KargoDoor"];

export default function SourcingPage() {
  return (
    <SiteShell>
      <PageHero>
        <span className="pill"><i />NEW SERVICE</span>
        <h1 id="sourcing-title">CHINA SOURCING</h1>
        <p className="lead">Boutique toys, brand merch, SWAG and corporate gifts, sourced in China.</p>
        <p className="lead hi">One team from finding the product to delivering it in the Philippines.</p>
        <a className="link-arr" style={{ color: "#7fd34c" }} href="#sourcing-quote">
          CONTACT US FOR A QUOTE <span className="arr">→</span>
        </a>
      </PageHero>

      <section className="band" style={{ paddingTop: 40 }} aria-labelledby="sourcing-what-title">
        <div className="wrap">
          <div className="allin-card rv">
            <h2 id="sourcing-what-title">WHAT WE CAN SOURCE FOR YOU</h2>
            <p className="allin-sub">For businesses, resellers and brands. Our sourcing team works on the ground in China.</p>
            <ul className="allin-grid rv-g" aria-labelledby="sourcing-what-title">
              {capabilities.map((item) => (
                <li key={item.title}>
                  <span className="allin-ico">{item.icon}</span>
                  <h3>{item.title}</h3>
                  <p>{item.body}</p>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      <section className="band tint" aria-labelledby="sourcing-steps-title">
        <div className="wrap">
          <div className="head rv">
            <h2 id="sourcing-steps-title">ONE-STOP SERVICE</h2>
            <p className="lead">You talk to one team. We handle the back-and-forth with factories, then ship it home.</p>
          </div>
          <ol className="allin">
            {steps.map((step, index) => <li key={step}>{index + 1}. {step}</li>)}
          </ol>
        </div>
      </section>

      <section className="band" id="sourcing-quote" aria-labelledby="sourcing-quote-title">
        <div className="wrap sourcing-split">
          <div className="stack rv">
            <h2 id="sourcing-quote-title">GET A SOURCING QUOTE</h2>
            <p className="lead">
              Every sourcing job is different, so we quote each one. Tell us what you are
              looking for and how many, and our team will get back to you.
            </p>
            <p className="muted">Prefer to chat? Send us photos or product links on Messenger.</p>
            <div>
              <MessengerLink className="btn btn-outline" target="_blank" rel="noopener noreferrer" analyticsEvent="contact">
                MESSAGE US
              </MessengerLink>
            </div>
            <p className="muted">
              Already have a supplier? You only need shipping. <Link className="inl" href="/services">See our shipping services</Link>.
            </p>
          </div>
          <SourcingForm />
        </div>
      </section>
    </SiteShell>
  );
}
