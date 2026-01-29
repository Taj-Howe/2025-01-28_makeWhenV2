import { describe, expect, it } from "vitest";
import { minutesToMs, msToMinutes } from "@/shared/time";

describe("time helpers", () => {
  it("converts minutes to ms", () => {
    expect(minutesToMs(2)).toBe(120000);
  });

  it("converts ms to minutes", () => {
    expect(msToMinutes(90000)).toBe(2);
  });
});
