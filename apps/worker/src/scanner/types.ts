// The shape of a finished scan. The database (M2b) and the dashboard (M2c)
// are built around these types, so they're kept small and explicit.

/** How badly an issue affects people using the page, as rated by axe-core. */
export type Impact = "critical" | "serious" | "moderate" | "minor";
export const IMPACTS: readonly Impact[] = ["critical", "serious", "moderate", "minor"];

/** One example of an element on the page that breaks a rule. */
export interface IssueExample {
  /** CSS selector pointing to the element */
  selector: string;
  /** The element's HTML, shortened */
  html: string;
}

/** One accessibility rule the page fails, with how many elements break it. */
export interface Issue {
  /** axe rule id, e.g. "image-alt" */
  ruleId: string;
  impact: Impact;
  /** Short summary of what's wrong, e.g. "Images must have alternative text" */
  help: string;
  /** Longer explanation of the rule */
  description: string;
  /** Deque's page explaining the rule and how to fix it */
  helpUrl: string;
  /** Related WCAG success criteria and standards, e.g. ["wcag2a", "wcag111"] */
  tags: string[];
  /** How many elements on the page break this rule */
  elementCount: number;
  /** A few of those elements (not all, to keep results small) */
  examples: IssueExample[];
}

export interface ScanResult {
  /** The URL that was submitted */
  requestedUrl: string;
  /** Where the browser ended up, after any redirects */
  finalUrl: string;
  pageTitle: string;
  scannedAt: string; // ISO date-time
  durationMs: number;
  /** 0-100, see score.ts for exactly how it's calculated */
  score: number;
  /** Failed rules per impact level */
  counts: Record<Impact, number>;
  issues: Issue[];
  /** Rules the page passed */
  passedRuleCount: number;
  /** Rules axe couldn't decide automatically and a person should check */
  needsReviewRuleCount: number;
  axeVersion: string;
}
