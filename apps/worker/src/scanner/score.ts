import type { Impact, Issue } from "./types.js";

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
//   - for every rule the page FAILS, subtract a penalty based on its impact;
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

export function calculateScore(issues: readonly Pick<Issue, "impact">[]): number {
  const penalty = issues.reduce((total, issue) => total + IMPACT_PENALTY[issue.impact], 0);
  return Math.max(0, 100 - penalty);
}
