import { sql } from "drizzle-orm";
import { boolean, index, integer, jsonb, pgEnum, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

// The database tables, written in TypeScript. drizzle-kit turns changes to this
// file into SQL migration files (see drizzle.config.ts).
//
//   pages  1 ──< many  scans  1 ──< many  issues
//
// - A PAGE is one URL people want checked. Its scans over time form the score history.
// - A SCAN is one run of the scanner on that page. It is ALSO the job in the
//   queue: a scan row starts as "queued", the worker claims it ("running"), and
//   it ends "done" (with results) or "failed" (with a reason). One table for
//   both means a job and its results can never get out of step.
// - An ISSUE is one failed accessibility rule found by a scan: a WCAG failure
//   (counts against the score) or a best-practice suggestion (doesn't).

export const scanStatus = pgEnum("scan_status", ["queued", "running", "done", "failed"]);
// Who asked for a scan: a public visitor (private result, rate-limited), or the
// owner (commands; these make up the public history of showcased pages).
export const scanSource = pgEnum("scan_source", ["visitor", "owner"]);
export const impact = pgEnum("impact", ["critical", "serious", "moderate", "minor"]);
// "wcag" failures lower the score; "best-practice" ones are shown as suggestions.
export const issueKind = pgEnum("issue_kind", ["wcag", "best-practice"]);

export const pages = pgTable("pages", {
  id: uuid().primaryKey().defaultRandom(),
  // Normalised (see normalisePageUrl in queue.ts), and unique, so the same page
  // submitted twice shares one history instead of starting two.
  url: text().notNull().unique(),
  // Chosen by the owner (npm run showcase). Only showcased pages appear on the
  // home page and have a public history; every other scan is reachable only
  // through its own unguessable link.
  showcased: boolean().notNull().default(false),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
});

export const scans = pgTable(
  "scans",
  {
    id: uuid().primaryKey().defaultRandom(),
    // "cascade": deleting a page deletes its scans too, instead of leaving orphans.
    pageId: uuid()
      .notNull()
      .references(() => pages.id, { onDelete: "cascade" }),

    // ----- The job part -----
    status: scanStatus().notNull().default("queued"),
    source: scanSource().notNull(),
    /** How many times a worker has started this scan (for retrying after a crash). */
    attempts: integer().notNull().default(0),
    /** Why it failed, in words a user can read. */
    error: text(),
    queuedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp({ withTimezone: true }),
    finishedAt: timestamp({ withTimezone: true }),

    // ----- The results part (empty until status is "done") -----
    finalUrl: text(),
    pageTitle: text(),
    score: integer(),
    criticalCount: integer(),
    seriousCount: integer(),
    moderateCount: integer(),
    minorCount: integer(),
    passedRuleCount: integer(),
    needsReviewRuleCount: integer(),
    axeVersion: text(),
    durationMs: integer(),
  },
  (table) => [
    // The worker asks "oldest queued scan?" every time it looks for work. This
    // PARTIAL index only contains queued rows, so it stays tiny however many
    // finished scans pile up, and that question stays instant.
    index("scans_queue_idx").on(table.queuedAt).where(sql`${table.status} = 'queued'`),
    // The dashboard asks "this page's scans, newest first" for the history chart.
    index("scans_page_history_idx").on(table.pageId, table.queuedAt.desc()),
  ],
);

/** One element example stored with an issue (kept small: selector + shortened HTML). */
export interface IssueExampleJson {
  selector: string;
  html: string;
}

export const issues = pgTable(
  "issues",
  {
    id: uuid().primaryKey().defaultRandom(),
    scanId: uuid()
      .notNull()
      .references(() => scans.id, { onDelete: "cascade" }),
    ruleId: text().notNull(),
    kind: issueKind().notNull(),
    impact: impact().notNull(),
    help: text().notNull(),
    description: text().notNull(),
    helpUrl: text().notNull(),
    tags: text().array().notNull(),
    elementCount: integer().notNull(),
    // JSON column: examples are only ever shown alongside their issue, never
    // searched on their own, so a separate table would add joins for nothing.
    examples: jsonb().$type<IssueExampleJson[]>().notNull(),
  },
  (table) => [index("issues_scan_idx").on(table.scanId)],
);

// Public submissions, kept ONLY to enforce the rate limits (see
// docs/concepts/rate-limiting-and-client-ips.md). Deliberately not linked to
// any scan or page: this table can say "this visitor submitted 3 scans in the
// last hour", but not which pages they scanned. Rows are deleted after a day.
export const submissions = pgTable(
  "submissions",
  {
    id: uuid().primaryKey().defaultRandom(),
    // A keyed hash of the visitor's IP address, never the address itself.
    visitorKey: text().notNull(),
    submittedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // "How many from this visitor in the last hour?"
    index("submissions_visitor_idx").on(table.visitorKey, table.submittedAt),
    // "How many from everyone in the last day?" and the daily clean-up.
    index("submissions_time_idx").on(table.submittedAt),
  ],
);
