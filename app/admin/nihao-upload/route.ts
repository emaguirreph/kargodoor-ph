import { niHaoUploadRequest } from "@/lib/admin/nihao-upload";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = (request: Request) => niHaoUploadRequest(request);
export const POST = (request: Request) => niHaoUploadRequest(request);
