import { describe, expect, it } from "vitest";
import { calculateScore, classifyRule } from "../src/scanner/score.ts";

describe("calculateScore", () => {
  it("gives 100 when no rules fail", () => {
    expect(calculateScore([])).toBe(100);
  });

  it("subtracts a penalty per failed WCAG rule, by impact", () => {
    // 10 + 7 + 3 + 1 = 21
    expect(
      calculateScore([
        { kind: "wcag", impact: "critical" },
        { kind: "wcag", impact: "serious" },
        { kind: "wcag", impact: "moderate" },
        { kind: "wcag", impact: "minor" },
      ]),
    ).toBe(79);
  });

  it("does not count best-practice suggestions", () => {
    expect(
      calculateScore([
        { kind: "best-practice", impact: "moderate" },
        { kind: "wcag", impact: "serious" },
      ]),
    ).toBe(93);
  });

  it("never goes below 0", () => {
    expect(calculateScore(Array.from({ length: 20 }, () => ({ kind: "wcag" as const, impact: "critical" as const })))).toBe(0);
  });
});

describe("classifyRule", () => {
  // Real tag lists from axe-core 4.x rules.
  it("treats rules with a WCAG tag as WCAG rules", () => {
    expect(classifyRule(["cat.text-alternatives", "wcag2a", "wcag111", "section508"])).toBe("wcag");
    expect(classifyRule(["cat.forms", "wcag21aa", "wcag135"])).toBe("wcag");
  });

  it("treats axe's own advice as best practice", () => {
    expect(classifyRule(["cat.keyboard", "best-practice"])).toBe("best-practice");
    expect(classifyRule(["cat.semantics", "best-practice"])).toBe("best-practice");
  });

  it("doesn't mistake other tags that merely contain 'wcag' for WCAG ones", () => {
    expect(classifyRule(["best-practice", "not-wcag"])).toBe("best-practice");
  });
});
