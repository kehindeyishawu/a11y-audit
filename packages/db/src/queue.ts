import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "./client.ts";
import { issues, pages, scans, submissions, type IssueExampleJson } from "./schema.ts";

// The job queue, kept in PostgreSQL (see docs/concepts/job-queues.md).
//
// Life of a scan:  queued ──claim──> running ──> done
//                                        └─────> failed
//
//   web app:  enqueueScan()     inserts a "queued" scan
//   worker:   claimNextScan()   takes the oldest queued scan and marks it "running"
//             completeScan()    stores the results, marks it "done"
//             failScan()        records the reason, marks it "failed"
//             recoverStuckScans()  fixes scans left "running" by a crashed worker

// ---------------------------------------------------------------------------
// Submitting
// ---------------------------------------------------------------------------

export class InvalidUrlError extends Error {
  override name = "InvalidUrlError";
}

/**
 * Makes equivalent URLs identical, so they share one page and one history:
 * "HTTPS://Example.com:443/#top" and "https://example.com/" are the same page.
 * Keeps the path and query, which can matter (?lang=fr is a different page).
 */
export function normalisePageUrl(rawUrl: string): string {
  let url: URL;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    throw new InvalidUrlError("Not a valid URL. Include the scheme, e.g. https://example.com");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new InvalidUrlError("Only http and https addresses can be scanned.");
  }
  url.hash = ""; // #section never reaches the server: same page
  return url.href; // URL already lowercases the host and drops default ports
}

/** Limits for public submissions. Owner tools (the enqueue command) pass none. */
export interface SubmissionLimits {
  /** Who is submitting: a keyed hash of their IP address (see the web app's visitor.ts). */
  visitorKey: string;
  /** New scans one visitor may start per rolling hour. */
  perVisitorPerHour: number;
  /** New scans all visitors together may start per rolling 24 hours. */
  perDay: number;
  /** Most scans allowed to wait or run at once; beyond that, the worker is too busy. */
  maxQueued: number;
}

export type LimitReason = "queue-full" | "daily-limit" | "visitor-limit";

/** A submission refused by a limit. The message is written for the visitor. */
export class SubmissionLimitError extends Error {
  override name = "SubmissionLimitError";
  constructor(
    readonly reason: LimitReason,
    message: string,
  ) {
    super(message);
  }
}

// Any fixed number works: it names the lock that lines up limited submissions
// (see enqueueScan). Every caller must use this same number.
const SUBMISSION_LOCK_ID = 7_301_001;

export interface EnqueueResult {
  scanId: string;
  pageId: string;
  /** False when an existing scan was reused (one waiting or running, or a recent result). */
  created: boolean;
}

export interface EnqueueOptions {
  /** Who is asking. Default "owner" (the commands). The web app passes "visitor". */
  source?: "visitor" | "owner";
  /** Public submissions only: refuse a new scan past these limits. */
  limits?: SubmissionLimits;
  /**
   * Visitors only: if the page has a successful scan that finished less than
   * this long ago, return it instead of scanning again (a short-lived cache).
   * Leave out to always scan fresh ("Scan again now").
   */
  reuseResultWithinMs?: number;
}

/**
 * Queues a scan of a URL, or shares an existing one:
 *  - a scan of this page that is already waiting or running: pressing "Scan"
 *    five times, or five people scanning one popular link, shouldn't make the
 *    worker do the same work five times;
 *  - for visitors, a successful scan that finished within `reuseResultWithinMs`.
 * Shared scans carry nothing about who asked, so sharing them is private.
 * Reusing a scan is free, so it never counts against the limits.
 *
 * Owner scans are never served from a visitor's scan: they make up the public
 * history of showcased pages, which should contain only the owner's scans.
 *
 * With `limits` (public submissions), a NEW scan is refused with a
 * SubmissionLimitError when the queue is full, the daily total is reached, or
 * this visitor has reached their hourly allowance.
 *
 * Only basic URL checks happen here. The full safety check (url-guard) runs in
 * the worker, which is the part that actually opens the page.
 */
export async function enqueueScan(db: Db, rawUrl: string, options: EnqueueOptions = {}): Promise<EnqueueResult> {
  const { source = "owner", limits, reuseResultWithinMs } = options;
  const url = normalisePageUrl(rawUrl);

  // A transaction: every check and insert happens together, or none does.
  return db.transaction(async (tx) => {
    if (limits) {
      // Count-then-insert has a gap: two submissions arriving together could
      // both count "4 of 5" and both get in. This lock makes limited
      // submissions take turns until the transaction ends ("xact"), so the
      // count is always exact. Each turn takes a few milliseconds, far
      // faster than visitors can submit. (The lock exists only in memory and
      // is released automatically, even if this code crashes.)
      await tx.execute(sql`SELECT pg_advisory_xact_lock(${SUBMISSION_LOCK_ID})`);
      // Housekeeping while we hold the lock: hashes older than a day are
      // no longer needed for any limit, so they're deleted (privacy).
      await tx.delete(submissions).where(sql`${submissions.submittedAt} < now() - interval '1 day'`);
    }

    // Insert the page, or do nothing if it exists, then read it back.
    // ("upsert": update-or-insert)
    await tx.insert(pages).values({ url }).onConflictDoNothing({ target: pages.url });
    const [page] = await tx.select({ id: pages.id }).from(pages).where(eq(pages.url, url)).for("update");
    if (!page) throw new Error("Page row missing right after insert"); // can't happen; satisfies the type checker

    // "for update" above locks the page row until this transaction ends, so two
    // simultaneous submissions of the same URL can't both pass this check.
    const [pending] = await tx
      .select({ id: scans.id })
      .from(scans)
      .where(
        and(
          eq(scans.pageId, page.id),
          inArray(scans.status, ["queued", "running"]),
          source === "owner" ? eq(scans.source, "owner") : undefined,
        ),
      )
      .limit(1);
    if (pending) return { scanId: pending.id, pageId: page.id, created: false };

    if (source === "visitor" && reuseResultWithinMs !== undefined) {
      const [recent] = await tx
        .select({ id: scans.id })
        .from(scans)
        .where(
          and(
            eq(scans.pageId, page.id),
            eq(scans.status, "done"),
            sql`${scans.finishedAt} > now() - make_interval(secs => ${reuseResultWithinMs / 1000})`,
          ),
        )
        .orderBy(desc(scans.finishedAt))
        .limit(1);
      if (recent) return { scanId: recent.id, pageId: page.id, created: false };
    }

    if (limits) await checkLimits(tx, limits);

    const [scan] = await tx.insert(scans).values({ pageId: page.id, source }).returning({ id: scans.id });
    if (!scan) throw new Error("Scan insert returned nothing");
    if (limits) await tx.insert(submissions).values({ visitorKey: limits.visitorKey });
    return { scanId: scan.id, pageId: page.id, created: true };
  });
}

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** Throws a SubmissionLimitError if any limit is reached. Cheapest checks first. */
async function checkLimits(tx: Tx, limits: SubmissionLimits): Promise<void> {
  // 1. Queue: protects the worker (one browser, one scan at a time).
  const [queue] = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(scans)
    .where(inArray(scans.status, ["queued", "running"]));
  if ((queue?.count ?? 0) >= limits.maxQueued) {
    throw new SubmissionLimitError("queue-full", "The scanner is busy right now. Please try again in a few minutes.");
  }

  // 2. Everyone today: a fixed ceiling on work per day, whatever happens below.
  const [today] = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(submissions)
    .where(sql`${submissions.submittedAt} > now() - interval '1 day'`);
  if ((today?.count ?? 0) >= limits.perDay) {
    throw new SubmissionLimitError(
      "daily-limit",
      "The scanner has reached its limit for today. Please try again tomorrow.",
    );
  }

  // 3. This visitor in the last hour. The oldest of those submissions tells
  //    them when a slot frees up.
  const [mine] = await tx
    .select({
      count: sql<number>`count(*)::int`,
      oldest: sql<string | null>`min(${submissions.submittedAt})`,
    })
    .from(submissions)
    .where(
      and(eq(submissions.visitorKey, limits.visitorKey), sql`${submissions.submittedAt} > now() - interval '1 hour'`),
    );
  if ((mine?.count ?? 0) >= limits.perVisitorPerHour) {
    const freesAt = new Date(mine?.oldest ?? Date.now()).getTime() + 60 * 60 * 1000;
    const minutes = Math.max(1, Math.ceil((freesAt - Date.now()) / 60_000));
    throw new SubmissionLimitError(
      "visitor-limit",
      `You can start ${limits.perVisitorPerHour} new scans per hour. Please try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`,
    );
  }
}

// ---------------------------------------------------------------------------
// Working (the worker)
// ---------------------------------------------------------------------------

export interface ClaimedScan {
  scanId: string;
  url: string;
  attempts: number;
}

/**
 * Takes the oldest queued scan and marks it "running", in ONE statement.
 * Returns null when the queue is empty.
 *
 * Why this exact SQL:
 * - FOR UPDATE locks the chosen row, so no other worker can take it as well.
 * - SKIP LOCKED makes another worker running the same query at the same moment
 *   skip rows that are locked and take the NEXT one, instead of waiting in line.
 *   Two workers can never claim the same scan, and neither is blocked.
 * - Doing select-and-update as one statement means there's no gap between
 *   "I found a job" and "I marked it mine" for another worker to slip into.
 *
 * Raw SQL rather than the query builder, because this is the heart of the queue
 * and is easiest to check when you can read it exactly as PostgreSQL runs it.
 */
export async function claimNextScan(db: Db): Promise<ClaimedScan | null> {
  const result = await db.execute<{ scan_id: string; url: string; attempts: number }>(sql`
    UPDATE scans
       SET status = 'running', started_at = now(), attempts = attempts + 1
     WHERE id = (
             SELECT id FROM scans
              WHERE status = 'queued'
              ORDER BY queued_at
              LIMIT 1
                FOR UPDATE SKIP LOCKED
           )
    RETURNING id AS scan_id,
              attempts,
              (SELECT url FROM pages WHERE pages.id = scans.page_id) AS url
  `);
  const row = result.rows[0];
  return row ? { scanId: row.scan_id, url: row.url, attempts: row.attempts } : null;
}

/** The results the worker hands over. Matches the scanner's ScanResult shape. */
export interface ScanOutcome {
  finalUrl: string;
  pageTitle: string;
  durationMs: number;
  score: number;
  /** Failed WCAG rules per impact (suggestions not included) */
  counts: { critical: number; serious: number; moderate: number; minor: number };
  passedRuleCount: number;
  needsReviewRuleCount: number;
  axeVersion: string;
  issues: {
    ruleId: string;
    kind: "wcag" | "best-practice";
    impact: "critical" | "serious" | "moderate" | "minor";
    help: string;
    description: string;
    helpUrl: string;
    tags: string[];
    elementCount: number;
    examples: IssueExampleJson[];
  }[];
}

/** Stores a finished scan's results and its issues together (one transaction). */
export async function completeScan(db: Db, scanId: string, outcome: ScanOutcome): Promise<void> {
  await db.transaction(async (tx) => {
    const updated = await tx
      .update(scans)
      .set({
        status: "done",
        error: null,
        finishedAt: new Date(),
        finalUrl: outcome.finalUrl,
        pageTitle: outcome.pageTitle,
        score: outcome.score,
        criticalCount: outcome.counts.critical,
        seriousCount: outcome.counts.serious,
        moderateCount: outcome.counts.moderate,
        minorCount: outcome.counts.minor,
        passedRuleCount: outcome.passedRuleCount,
        needsReviewRuleCount: outcome.needsReviewRuleCount,
        axeVersion: outcome.axeVersion,
        durationMs: outcome.durationMs,
      })
      // Only a scan we still own. If recovery already gave it away (we were too
      // slow), don't overwrite: the other attempt's result wins.
      .where(and(eq(scans.id, scanId), eq(scans.status, "running")))
      .returning({ id: scans.id });
    if (updated.length === 0) return;

    if (outcome.issues.length > 0) {
      await tx.insert(issues).values(outcome.issues.map((issue) => ({ ...issue, scanId })));
    }
  });
}

/** Marks a scan failed with a reason a user can read. */
export async function failScan(db: Db, scanId: string, reason: string): Promise<void> {
  await db
    .update(scans)
    .set({ status: "failed", error: reason.slice(0, 1000), finishedAt: new Date() })
    .where(and(eq(scans.id, scanId), eq(scans.status, "running")));
}

/**
 * If a worker crashes (or the server restarts) mid-scan, that scan stays
 * "running" forever. This puts such scans back in the queue, or fails them
 * once they've been tried `maxAttempts` times, since a page that crashes the
 * scanner every time shouldn't be retried for ever.
 *
 * Returns how many scans were requeued and failed.
 */
export async function recoverStuckScans(
  db: Db,
  options: { stuckAfterMs: number; maxAttempts: number },
): Promise<{ requeued: number; failed: number }> {
  const result = await db.execute<{ status: "queued" | "failed" }>(sql`
    UPDATE scans
       SET status      = CASE WHEN attempts >= ${options.maxAttempts} THEN 'failed'::scan_status ELSE 'queued'::scan_status END,
           error       = CASE WHEN attempts >= ${options.maxAttempts} THEN 'The scan stopped unexpectedly several times and was abandoned.' ELSE NULL END,
           finished_at = CASE WHEN attempts >= ${options.maxAttempts} THEN now() ELSE NULL END,
           started_at  = NULL
     WHERE status = 'running'
       AND started_at < now() - make_interval(secs => ${options.stuckAfterMs / 1000})
    RETURNING status
  `);
  return {
    requeued: result.rows.filter((r) => r.status === "queued").length,
    failed: result.rows.filter((r) => r.status === "failed").length,
  };
}

// ---------------------------------------------------------------------------
// Reading (the dashboard, M2c)
// ---------------------------------------------------------------------------

/** One scan with its page URL and issues (most serious first), or null. */
export async function getScan(db: Db, scanId: string) {
  const scan = await db.query.scans.findFirst({ where: eq(scans.id, scanId) });
  if (!scan) return null;
  const [page] = await db.select({ url: pages.url, showcased: pages.showcased }).from(pages).where(eq(pages.id, scan.pageId));
  const scanIssues = await db
    .select()
    .from(issues)
    .where(eq(issues.scanId, scanId))
    // Enum order is critical, serious, moderate, minor, so ascending = most serious first.
    .orderBy(issues.impact, desc(issues.elementCount));
  return { ...scan, url: page?.url ?? "", showcased: page?.showcased ?? false, issues: scanIssues };
}

export interface PageSummary {
  pageId: string;
  url: string;
  /** The most recent scan, whatever its status. */
  latestScanId: string;
  latestStatus: "queued" | "running" | "done" | "failed";
  latestQueuedAt: Date;
  /** Score and time of the most recent SUCCESSFUL scan (null if none yet). */
  lastScore: number | null;
  lastScannedAt: Date | null;
}

/**
 * The showcased pages (the public home-page list), each with its latest owner
 * scan and latest owner score, most recently scanned first. Visitors' scans
 * never appear here.
 */
export async function listShowcasedPages(db: Db, limit = 100): Promise<PageSummary[]> {
  // LATERAL lets each page run its own small "latest scan" subquery. Both are
  // answered from the (page_id, queued_at DESC) index without reading old scans.
  const result = await db.execute<{
    page_id: string;
    url: string;
    latest_scan_id: string;
    latest_status: PageSummary["latestStatus"];
    latest_queued_at: string;
    last_score: number | null;
    last_scanned_at: string | null;
  }>(sql`
    SELECT p.id AS page_id, p.url,
           latest.id AS latest_scan_id, latest.status AS latest_status, latest.queued_at AS latest_queued_at,
           done.score AS last_score, done.finished_at AS last_scanned_at
      FROM pages p
      JOIN LATERAL (
             SELECT id, status, queued_at FROM scans
              WHERE page_id = p.id AND source = 'owner' ORDER BY queued_at DESC LIMIT 1
           ) latest ON true
      LEFT JOIN LATERAL (
             SELECT score, finished_at FROM scans
              WHERE page_id = p.id AND source = 'owner' AND status = 'done' ORDER BY queued_at DESC LIMIT 1
           ) done ON true
     WHERE p.showcased
     ORDER BY latest.queued_at DESC
     LIMIT ${limit}
  `);
  return result.rows.map((r) => ({
    pageId: r.page_id,
    url: r.url,
    latestScanId: r.latest_scan_id,
    latestStatus: r.latest_status,
    latestQueuedAt: new Date(r.latest_queued_at),
    lastScore: r.last_score,
    lastScannedAt: r.last_scanned_at ? new Date(r.last_scanned_at) : null,
  }));
}

/** One page and all its scans, newest first (for the history view). Null if not found. */
/**
 * A showcased page's public history: the owner's scans, newest first.
 * Null for pages that aren't showcased, so visitors' pages have no public
 * history at all (the page shows "not found", same as a page that doesn't exist).
 */
export async function getPageHistory(db: Db, pageId: string) {
  const [page] = await db.select().from(pages).where(and(eq(pages.id, pageId), eq(pages.showcased, true)));
  if (!page) return null;
  const history = await db
    .select({
      id: scans.id,
      status: scans.status,
      score: scans.score,
      error: scans.error,
      queuedAt: scans.queuedAt,
      finishedAt: scans.finishedAt,
      criticalCount: scans.criticalCount,
      seriousCount: scans.seriousCount,
      moderateCount: scans.moderateCount,
      minorCount: scans.minorCount,
      // Best-practice rules failed: shown beside the score, never part of it.
      // Null until the scan is done, like the counts above.
      // Written as plain SQL with table names spelled out: Drizzle prints
      // scans.id as a bare "id", which inside the subquery would mean
      // issues.id, and the count would always be 0 (caught by a test).
      suggestionCount: sql<number | null>`CASE WHEN scans.status = 'done' THEN
        (SELECT count(*)::int FROM issues WHERE issues.scan_id = scans.id AND issues.kind = 'best-practice')
      END`,
    })
    .from(scans)
    .where(and(eq(scans.pageId, pageId), eq(scans.source, "owner")))
    .orderBy(desc(scans.queuedAt));
  return { ...page, scans: history };
}

/** Owner command: shows or hides a page on the public dashboard. Creates the page if needed. */
export async function setShowcased(db: Db, rawUrl: string, showcased: boolean): Promise<{ pageId: string; url: string }> {
  const url = normalisePageUrl(rawUrl);
  const [page] = await db
    .insert(pages)
    .values({ url, showcased })
    .onConflictDoUpdate({ target: pages.url, set: { showcased } })
    .returning({ pageId: pages.id, url: pages.url });
  if (!page) throw new Error("Page upsert returned nothing");
  return page;
}

/** True if the text is a well-formed UUID (ids in URLs come from visitors, so check before querying). */
export function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

// ---------------------------------------------------------------------------
// Housekeeping (the worker runs this once a day)
// ---------------------------------------------------------------------------

/** Visitors' results are kept this long, then deleted (the result page says when). */
export const VISITOR_RESULT_RETENTION_DAYS = 30;

export interface CleanupCounts {
  scans: number;
  pages: number;
  submissions: number;
}

/**
 * Deletes what is no longer needed, for privacy and to keep the database small:
 *  - visitors' scans older than the retention period (their issues go with
 *    them: "on delete cascade"). Owner scans are kept: they are the public
 *    history. Scans still waiting or running are never touched.
 *  - pages left with no scans that aren't showcased: even a bare URL says
 *    what someone once scanned.
 *  - rate-limit hashes older than a day (also tidied on each submission, but
 *    a quiet day has no submissions to do it).
 */
export async function deleteExpiredData(
  db: Db,
  retentionDays = VISITOR_RESULT_RETENTION_DAYS,
): Promise<CleanupCounts> {
  return db.transaction(async (tx) => {
    const oldScans = await tx
      .delete(scans)
      .where(
        and(
          eq(scans.source, "visitor"),
          inArray(scans.status, ["done", "failed"]),
          sql`${scans.queuedAt} < now() - make_interval(days => ${retentionDays})`,
        ),
      )
      .returning({ id: scans.id });
    const emptyPages = await tx
      .delete(pages)
      .where(
        and(
          eq(pages.showcased, false),
          // Table names written out in full. (Here Drizzle would print
          // ${pages.id} as "pages"."id", which is fine, but in single-table
          // SELECTs it prints a bare "id": see getPageHistory. Spelling them
          // out is the safe habit for raw SQL.)
          sql`NOT EXISTS (SELECT 1 FROM scans WHERE scans.page_id = pages.id)`,
        ),
      )
      .returning({ id: pages.id });
    const oldHashes = await tx
      .delete(submissions)
      .where(sql`${submissions.submittedAt} < now() - interval '1 day'`)
      .returning({ id: submissions.id });
    return { scans: oldScans.length, pages: emptyPages.length, submissions: oldHashes.length };
  });
}

/**
 * Owner command: deletes one scan on request (e.g. a visitor asking for their
 * result to be removed, as the privacy page offers). Its issues go with it,
 * and its page too if nothing else uses it and it isn't showcased.
 * Returns false if there was no such scan.
 */
export async function deleteScan(db: Db, scanId: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [deleted] = await tx.delete(scans).where(eq(scans.id, scanId)).returning({ pageId: scans.pageId });
    if (!deleted) return false;
    await tx
      .delete(pages)
      .where(
        and(
          eq(pages.id, deleted.pageId),
          eq(pages.showcased, false),
          sql`NOT EXISTS (SELECT 1 FROM scans WHERE scans.page_id = pages.id)`,
        ),
      );
    return true;
  });
}
