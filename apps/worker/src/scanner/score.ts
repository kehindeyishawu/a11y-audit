import type { Impact, Issue, IssueKind } from "./types.ts";

// Turns a scan's issues into a single 0-100 number for the dashboard and the
// history chart.
//
// IMPORTANT: this is this project's own rule of thumb, not an official
// accessibility measure. No single number can say a site "is accessible";
// automated tools only catch part of the problems, and the dashboard says so.
// The score is useful for one thing: seeing whether a site gets better or
// worse over time.
//
// How it works:
//   - start at 100;
//   - for every WCAG rule the page FAILS, subtract a penalty based on its impact;
//   - best-practice rules don't count: they're suggestions (see classifyRule);
//   - never go below 0.
//
// Penalties count failed RULES, not failing elements. A page with 40 images
// missing alt text has one problem to fix (add alt text to images), not 40
// separate problems, and counting elements would push almost every real site to 0.
// The number of affected elements is still shown next to each issue.

export const IMPACT_PENALTY: Record<Impact, number> = {
  critical: 10, // blocks some people from using the page at all
  serious: 7, // makes the page very hard to use for some people
  moderate: 3, // causes noticeable difficulty
  minor: 1, // an annoyance
};

export function calculateScore(issues: readonly Pick<Issue, "impact" | "kind">[]): number {
  const penalty = issues
    .filter((issue) => issue.kind === "wcag")
    .reduce((total, issue) => total + IMPACT_PENALTY[issue.impact], 0);
  return Math.max(0, 100 - penalty);
}

// axe-core tags every rule with what it checks. WCAG rules carry tags like
// "wcag2a" (WCAG 2.0 level A), "wcag21aa" or "wcag143" (success criterion
// 1.4.3); axe's own advice carries only "best-practice". A rule with any WCAG
// tag is treated as a WCAG rule, even if it is also tagged best-practice.
// (Scanning the W3C's "after" demo and GOV.UK showed why this matters: their
// only findings were best-practice rules, which made fixed pages look broken.)
export function classifyRule(tags: readonly string[]): IssueKind {
  return tags.some((tag) => /^wcag\d/.test(tag)) ? "wcag" : "best-practice";
}
