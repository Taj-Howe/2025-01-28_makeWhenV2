import { describe, it } from "vitest";

const databaseUrl = process.env.DATABASE_URL_TEST;

describe("migrations", () => {
  if (!databaseUrl) {
    it.skip("skips when DATABASE_URL_TEST is not configured", () => {});
    return;
  }

  it("applies migrations to the test database", async () => {
    const { runMigrations } = await import("../../../scripts/db/migrate-lib.js");
    await runMigrations(databaseUrl);
  });
});
