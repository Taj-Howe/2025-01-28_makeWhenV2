import { handleOpsRequest } from "@/server/http/ops";

export async function POST(request: Request) {
  return handleOpsRequest(request);
}
