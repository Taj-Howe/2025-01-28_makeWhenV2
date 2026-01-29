import { describe, expect, it } from "vitest";
import { handleQueriesRequest } from "@/server/http/queries";

describe("queries contract", () => {
  it("returns 400 for invalid payloads", async () => {
    const response = await handleQueriesRequest(
      new Request("http://localhost/api/query", { method: "POST", body: "{}" }),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ ok: false });
  });
});
