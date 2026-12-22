import { bookingsPage } from "@/lib/admin/bookings";
import { handleAdmin } from "@/lib/admin/handler";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Online sign-ups are a tab of Customers; everything else is the customer list and pages.
const handle = (request: Request) => {
  const query = new URL(request.url).searchParams;
  return query.has("signups") || query.has("signup") ? bookingsPage(request) : handleAdmin(request, "customers");
};
export const GET = handle;
export const POST = handle;
