import { describe, expect, it } from "vitest";
import { handleOpsRequest } from "@/server/http/ops";

describe("ops contract", () => {
  it("returns 400 for invalid payloads", async () => {
    const response = await handleOpsRequest(
      new Request("http://localhost/api/ops", { method: "POST", body: "{}" }),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ ok: false });
  });
});
