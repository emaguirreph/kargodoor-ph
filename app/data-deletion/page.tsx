import Link from "next/link";
import { LegalPage, LEGAL_UPDATED, SUPPORT_EMAIL } from "@/components/legal/legal-page";
import { pageMetadata } from "@/lib/seo";

export const metadata = pageMetadata(
  "Data Deletion | KargoDoor PH",
  "How to ask KargoDoor PH to delete your information, including data from Facebook Messenger.",
  "/data-deletion",
);

export default function DataDeletionPage() {
  return (
    <LegalPage title="DATA DELETION" updated={LEGAL_UPDATED}>
      <p>You can ask KargoDoor PH to delete the information we hold about you, including what we received from Facebook Messenger or Instagram.</p>

      <h2>How to ask</h2>
      <ol>
        <li>Email <a href={`mailto:${SUPPORT_EMAIL}?subject=Delete%20my%20data`}>{SUPPORT_EMAIL}</a> with the subject &ldquo;Delete my data&rdquo;, <b>or</b> send &ldquo;DELETE MY DATA&rdquo; to our Facebook Page on Messenger.</li>
        <li>Include your name and the mobile number or Facebook name you used with us, so we can find your records.</li>
      </ol>

      <h2>What happens next</h2>
      <ul>
        <li>We confirm we received your request within 3 business days.</li>
        <li>We delete your lead details, Messenger data (Page-scoped ID, message records, follow-up history), and customer portal account within 30 days, and tell you when it&apos;s done.</li>
        <li>If you have a shipment in progress, we finish or cancel it first.</li>
        <li>Invoices and payment records we must keep under Philippine tax law are kept only for the required period and are not used for marketing.</li>
      </ul>

      <h2>Stop messages only</h2>
      <p>If you only want us to stop follow-up messages, just reply &ldquo;STOP&rdquo; in the chat or tell us by email.</p>

      <p>Read our full <Link href="/privacy-policy">Privacy Policy</Link>.</p>
    </LegalPage>
  );
}
