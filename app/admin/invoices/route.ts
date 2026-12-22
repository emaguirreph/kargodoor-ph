import { handleBilling } from "@/lib/admin/billing";
import { bookingsPage } from "@/lib/admin/bookings";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// A customer's proof of payment is checked here, under Invoices & Payments.
const handle = (request: Request) =>
  new URL(request.url).searchParams.has("review_proof") ? bookingsPage(request) : handleBilling(request);
export const GET = handle;
export const POST = handle;
