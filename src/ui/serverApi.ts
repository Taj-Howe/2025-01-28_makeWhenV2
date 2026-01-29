export type QueryRequest = {
  name: string;
  params: unknown;
};

export type OpRequest = {
  name: string;
  payload: unknown;
};

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    const raw = await response.text().catch(() => "");
    let errorBody: Record<string, unknown> = {};
    try {
      errorBody = raw ? JSON.parse(raw) : {};
    } catch (error) {
      errorBody = {};
    }
    const code =
      (errorBody as { code?: string; error?: string })?.code ??
      (errorBody as { error?: string })?.error ??
      "REQUEST_FAILED";
    const op = (errorBody as { op?: string })?.op;
    const details = (errorBody as { details?: unknown })?.details;
    console.error("API error", url, response.status, { code, op, details, raw, errorBody });
    const err = new Error(code);
    (err as { code?: string; op?: string; details?: unknown; status?: number }).code = code;
    (err as { code?: string; op?: string; details?: unknown; status?: number }).op = op;
    (err as { code?: string; op?: string; details?: unknown; status?: number }).details = details;
    (err as { code?: string; op?: string; details?: unknown; status?: number }).status = response.status;
    throw err;
  }
  return response.json() as Promise<T>;
}

export async function runQuery<T>(request: QueryRequest): Promise<T> {
  return postJson<T>("/api/query", request);
}

export async function runOp<T>(request: OpRequest): Promise<T> {
  return postJson<T>("/api/ops", request);
}
