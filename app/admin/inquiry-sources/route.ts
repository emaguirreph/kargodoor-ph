import { sourceReportPage } from "@/lib/admin/source-report";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = (request: Request) => sourceReportPage(request);
