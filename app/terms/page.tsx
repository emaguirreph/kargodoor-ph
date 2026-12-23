import Link from "next/link";
import { LegalPage, LEGAL_UPDATED, SUPPORT_EMAIL } from "@/components/legal/legal-page";
import { pageMetadata } from "@/lib/seo";

export const metadata = pageMetadata(
  "Terms of Service | KargoDoor PH",
  "Terms for using the KargoDoor PH website, quotes and China to Philippines shipping service.",
  "/terms",
);

export default function TermsPage() {
  return (
    <LegalPage title="TERMS OF SERVICE" updated={LEGAL_UPDATED}>
      <p>These terms apply when you use kargodoorph.com, message us, or ship with KargoDoor PH, operated by KARGODOOR CARGO FORWARDING. By using our service you agree to them.</p>

      <h2>Quotes and rates</h2>
      <ul>
        <li>Website calculator results and chat estimates are estimates only. Your final charge is based on the actual size (CBM) and weight measured at our warehouse and the item category.</li>
        <li>Your official quotation states the rate, what it includes, and how long it is valid.</li>
      </ul>

      <h2>Your cargo</h2>
      <ul>
        <li>You are responsible for describing your items truthfully and for making sure they are legal to export from China and import into the Philippines.</li>
        <li>We may refuse or hold items that are prohibited, restricted, or wrongly declared. Extra charges caused by wrong declarations are yours.</li>
        <li>Delivery times (for example sea 3–5 weeks, air 5–7 days) are estimates and can change because of suppliers, customs, weather, or carriers.</li>
      </ul>

      <h2>Payment and release</h2>
      <ul>
        <li>Payment is due as stated on your invoice. We release cargo once it is fully paid.</li>
        <li>Storage or other fees may apply if cargo is not picked up on time, as stated in your quotation or invoice.</li>
      </ul>

      <h2>Messages</h2>
      <p>When you message us or give us your number, we may send replies and follow-ups about your inquiry or shipment. Reply &ldquo;STOP&rdquo; any time to stop follow-ups.</p>

      <h2>Liability</h2>
      <p>We handle your cargo with care and coordinate with our partners. Our responsibility for loss or damage is limited to what is stated in your quotation or agreed in writing, and to what Philippine law requires.</p>

      <h2>Privacy</h2>
      <p>See our <Link href="/privacy-policy">Privacy Policy</Link> and <Link href="/data-deletion">Data Deletion</Link> page.</p>

      <h2>Contact</h2>
      <p>Email <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a> or call +63 919 932 3077.</p>
    </LegalPage>
  );
}
