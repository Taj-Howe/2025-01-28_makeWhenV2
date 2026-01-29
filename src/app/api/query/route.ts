import { handleQueriesRequest } from "@/server/http/queries";

export async function POST(request: Request) {
  return handleQueriesRequest(request);
}
