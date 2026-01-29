import { runOp } from "@/server/ops";

export async function handleOpsRequest(request: Request): Promise<Response> {
  if (request.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }
  try {
    const body = await request.json();
    const result = await runOp(body);
    return Response.json(result, { status: result.ok ? 200 : 400 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "INVALID_REQUEST";
    return Response.json({ ok: false, error: message }, { status: 400 });
  }
}
