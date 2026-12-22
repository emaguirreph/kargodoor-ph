import { statusUpdatesRequest } from "@/lib/admin/status-updates";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = (request: Request) => statusUpdatesRequest(request);
export const POST = (request: Request) => statusUpdatesRequest(request);
