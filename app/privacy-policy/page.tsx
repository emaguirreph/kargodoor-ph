import Link from "next/link";
import { LegalPage, LEGAL_UPDATED, SUPPORT_EMAIL } from "@/components/legal/legal-page";
import { pageMetadata } from "@/lib/seo";

export const metadata = pageMetadata(
  "Privacy Policy | KargoDoor PH",
  "How KargoDoor PH collects, uses and protects your information when you get a quote, book a shipment or message us.",
  "/privacy-policy",
);

export default function PrivacyPolicyPage() {
  return (
    <LegalPage title="PRIVACY POLICY" updated={LEGAL_UPDATED}>
      <p>KargoDoor PH, operated by KARGODOOR CARGO FORWARDING (&ldquo;we&rdquo;, &ldquo;us&rdquo;), ships cargo from China to the Philippines. This policy explains what information we collect, why, and how you can control it. We follow the Philippine Data Privacy Act of 2012 (Republic Act No. 10173).</p>

      <h2>What we collect</h2>
      <ul>
        <li><b>Details you give us:</b> your name, mobile number, email address, delivery address, and details about your cargo (item, quantity, size, weight, supplier) when you use our rate calculator, chat assistant, booking form, customer portal, or message us.</li>
        <li><b>Messenger and Instagram messages:</b> when you message our Facebook Page, Meta shares with us your Page-scoped ID, your public profile name, the messages you send, and when you sent them.</li>
        <li><b>Shipment and payment records:</b> tracking numbers, invoices, payments and proof of payment you upload.</li>
        <li><b>Website usage:</b> pages visited and device type through Google Analytics and cookies.</li>
        <li><b>How you found us:</b> a cookie remembers for 90 days whether you came from Google, Facebook, a referral link or another website, and we save that with your inquiry. We do not save your IP address with it.</li>
      </ul>

      <h2>How we use it</h2>
      <ul>
        <li>To give you quotes, book and ship your cargo, send updates, and arrange delivery.</li>
        <li>To answer your messages, including automatic replies to common questions and one follow-up message on Messenger within 24 hours of your last message.</li>
        <li>To follow up on quotes you asked for. You can tell us to stop at any time.</li>
        <li>To bill you, keep accounting and tax records, and prevent fraud.</li>
        <li>To improve our website and services.</li>
      </ul>
      <p>We do not sell your information.</p>

      <h2>Who we share it with</h2>
      <ul>
        <li>Our logistics partners, warehouses, and couriers in China and the Philippines, only as needed to move and deliver your cargo.</li>
        <li>Service providers that run our systems: Meta (Messenger), Cloudflare (website hosting and database), Google (analytics), and our email provider.</li>
        <li>Government agencies when the law requires it (for example customs or tax authorities).</li>
      </ul>

      <h2>How long we keep it</h2>
      <p>We keep lead and message information for as long as needed to serve you, and shipment, invoice and payment records for as long as Philippine tax law requires. After that, we delete or anonymize it.</p>

      <h2>Your rights</h2>
      <p>You may ask to see, correct, or delete your information, or object to follow-up messages. See our <Link href="/data-deletion">Data Deletion</Link> page, or email us at <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.</p>

      <h2>Security</h2>
      <p>Our admin system is protected by sign-in and access controls, and connections to our website are encrypted. No system is perfectly secure, so please don&apos;t send passwords or bank PINs through chat.</p>

      <h2>Contact</h2>
      <p>KargoDoor PH · Email <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a> · Phone +63 919 932 3077 · Facebook: KargoDoor PH. See also our <Link href="/terms">Terms of Service</Link>.</p>
    </LegalPage>
  );
}
