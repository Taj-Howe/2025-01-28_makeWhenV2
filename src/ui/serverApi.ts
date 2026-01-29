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
    console.error("API error", url, response.status, errorBody || raw);
    throw new Error((errorBody as { error?: string })?.error ?? raw ?? "Request failed");
  }
  return response.json() as Promise<T>;
}

export async function runQuery<T>(request: QueryRequest): Promise<T> {
  return postJson<T>("/api/query", request);
}

export async function runOp<T>(request: OpRequest): Promise<T> {
  return postJson<T>("/api/ops", request);
}
