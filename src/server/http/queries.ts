import { runQuery } from "@/server/queries";

export async function handleQueriesRequest(request: Request): Promise<Response> {
  if (request.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }
  const body = await request.json();
  const result = await runQuery(body);
  return Response.json(result, { status: result.ok ? 200 : 400 });
}
