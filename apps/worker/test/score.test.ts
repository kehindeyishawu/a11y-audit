import { describe, expect, it } from "vitest";
import { calculateScore } from "../src/scanner/score.js";

describe("calculateScore", () => {
  it("gives 100 when no rules fail", () => {
    expect(calculateScore([])).toBe(100);
  });

  it("subtracts a penalty per failed rule, by impact", () => {
    // 10 + 7 + 3 + 1 = 21
    expect(
      calculateScore([{ impact: "critical" }, { impact: "serious" }, { impact: "moderate" }, { impact: "minor" }]),
    ).toBe(79);
  });

  it("never goes below 0", () => {
    expect(calculateScore(Array.from({ length: 20 }, () => ({ impact: "critical" as const })))).toBe(0);
  });
});
