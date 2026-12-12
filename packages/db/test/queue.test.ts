import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  claimNextScan,
  completeScan,
  enqueueScan,
  failScan,
  getPageHistory,
  getScan,
  isUuid,
  deleteExpiredData,
  deleteScan,
  issues,
  listShowcasedPages,
  submissions,
  setShowcased,
  InvalidUrlError,
  normalisePageUrl,
  recoverStuckScans,
  scans,
  type ScanOutcome,
} from "../src/index.ts";
import { createTestDatabase, type TestDatabase } from "../src/testing.ts";

// These tests run against a real PostgreSQL (npm run db:up), in a throwaway
// database, because the queue's correctness depends on real locking behaviour
// that a fake can't reproduce.

let t: TestDatabase;
beforeAll(async () => {
  t = await createTestDatabase("a11y_audit_test_db");
}, 30_000);
afterAll(async () => t?.close());
beforeEach(async () => t.reset());

const outcome = (overrides: Partial<ScanOutcome> = {}): ScanOutcome => ({
  finalUrl: "https://example.com/",
  pageTitle: "Example",
  durationMs: 1234,
  score: 83,
  counts: { critical: 1, serious: 1, moderate: 0, minor: 0 },
  passedRuleCount: 20,
  needsReviewRuleCount: 2,
  axeVersion: "4.14.1",
  issues: [
    { ruleId: "color-contrast", kind: "wcag", impact: "serious", help: "Contrast", description: "d", helpUrl: "https://x/cc", tags: ["wcag2aa"], elementCount: 3, examples: [{ selector: "p", html: "<p>" }] },
    { ruleId: "image-alt", kind: "wcag", impact: "critical", help: "Alt text", description: "d", helpUrl: "https://x/ia", tags: ["wcag2a"], elementCount: 2, examples: [] },
  ],
  ...overrides,
});

describe("normalisePageUrl", () => {
  it("treats equivalent URLs as the same page", () => {
    expect(normalisePageUrl("HTTPS://Example.COM:443/#top")).toBe("https://example.com/");
    expect(normalisePageUrl("  https://example.com/a?lang=fr  ")).toBe("https://example.com/a?lang=fr");
  });
  it("rejects anything that isn't an http(s) URL", () => {
    expect(() => normalisePageUrl("example.com")).toThrow(InvalidUrlError);
    expect(() => normalisePageUrl("ftp://example.com")).toThrow(InvalidUrlError);
  });
});

describe("enqueueScan", () => {
  it("queues a scan and creates the page", async () => {
    const result = await enqueueScan(t.db, "https://example.com");
    expect(result.created).toBe(true);
    const scan = await getScan(t.db, result.scanId);
    expect(scan).toMatchObject({ status: "queued", url: "https://example.com/", attempts: 0 });
  });

  it("reuses a scan that is still waiting instead of adding a duplicate", async () => {
    const first = await enqueueScan(t.db, "https://example.com/");
    const second = await enqueueScan(t.db, "https://EXAMPLE.com/#again");
    expect(second).toEqual({ ...first, created: false });
  });

  it("starts a new scan once the previous one has finished, under the same page", async () => {
    const first = await enqueueScan(t.db, "https://example.com/");
    await claimNextScan(t.db);
    await completeScan(t.db, first.scanId, outcome());
    const second = await enqueueScan(t.db, "https://example.com/");
    expect(second.created).toBe(true);
    expect(second.pageId).toBe(first.pageId); // same history
  });

  it("never creates duplicates when the same URL is submitted many times at once", async () => {
    const results = await Promise.all(Array.from({ length: 8 }, () => enqueueScan(t.db, "https://example.com/")));
    expect(new Set(results.map((r) => r.scanId)).size).toBe(1);
  });
});

describe("claimNextScan", () => {
  it("returns null when there is nothing to do", async () => {
    expect(await claimNextScan(t.db)).toBeNull();
  });

  it("takes the oldest queued scan first and marks it running", async () => {
    const a = await enqueueScan(t.db, "https://a.example/");
    await enqueueScan(t.db, "https://b.example/");
    const claimed = await claimNextScan(t.db);
    expect(claimed).toEqual({ scanId: a.scanId, url: "https://a.example/", attempts: 1 });
    expect((await getScan(t.db, a.scanId))?.status).toBe("running");
  });

  it("never gives the same scan to two workers claiming at the same moment", async () => {
    // Ten "workers" race for five jobs: each job must be claimed exactly once.
    for (const name of ["a", "b", "c", "d", "e"]) await enqueueScan(t.db, `https://${name}.example/`);
    const claims = await Promise.all(Array.from({ length: 10 }, () => claimNextScan(t.db)));
    const ids = claims.filter((c) => c !== null).map((c) => c.scanId);
    expect(ids).toHaveLength(5);
    expect(new Set(ids).size).toBe(5);
  });
});

describe("completeScan and failScan", () => {
  it("stores results and issues, most serious issue first", async () => {
    const { scanId } = await enqueueScan(t.db, "https://example.com/");
    await claimNextScan(t.db);
    await completeScan(t.db, scanId, outcome());

    const scan = await getScan(t.db, scanId);
    expect(scan).toMatchObject({ status: "done", score: 83, criticalCount: 1, pageTitle: "Example" });
    expect(scan?.finishedAt).toBeInstanceOf(Date);
    expect(scan?.issues.map((i) => i.ruleId)).toEqual(["image-alt", "color-contrast"]);
  });

  it("records why a scan failed", async () => {
    const { scanId } = await enqueueScan(t.db, "https://example.com/");
    await claimNextScan(t.db);
    await failScan(t.db, scanId, "The page could not be loaded: timeout");
    expect(await getScan(t.db, scanId)).toMatchObject({ status: "failed", error: "The page could not be loaded: timeout" });
  });

  it("ignores results for a scan it no longer owns", async () => {
    const { scanId } = await enqueueScan(t.db, "https://example.com/");
    await claimNextScan(t.db);
    await failScan(t.db, scanId, "first");
    await completeScan(t.db, scanId, outcome()); // too late: already failed
    const scan = await getScan(t.db, scanId);
    expect(scan).toMatchObject({ status: "failed", error: "first" });
    expect(scan?.issues).toEqual([]);
  });
});

describe("recoverStuckScans", () => {
  /** Pretends the scan started `minutes` ago (as if its worker crashed then). */
  const backdate = (scanId: string, minutes: number) =>
    t.db
      .update(scans)
      .set({ startedAt: sql`now() - make_interval(mins => ${minutes})` })
      .where(eq(scans.id, scanId));

  it("puts long-running scans back in the queue", async () => {
    const { scanId } = await enqueueScan(t.db, "https://example.com/");
    await claimNextScan(t.db);
    await backdate(scanId, 10);
    expect(await recoverStuckScans(t.db, { stuckAfterMs: 5 * 60_000, maxAttempts: 3 })).toEqual({ requeued: 1, failed: 0 });
    expect((await getScan(t.db, scanId))?.status).toBe("queued");
  });

  it("leaves scans that are still within their time alone", async () => {
    await enqueueScan(t.db, "https://example.com/");
    await claimNextScan(t.db);
    expect(await recoverStuckScans(t.db, { stuckAfterMs: 5 * 60_000, maxAttempts: 3 })).toEqual({ requeued: 0, failed: 0 });
  });

  it("gives up after the maximum number of attempts", async () => {
    const { scanId } = await enqueueScan(t.db, "https://example.com/");
    for (let attempt = 1; attempt <= 3; attempt++) {
      await claimNextScan(t.db);
      await backdate(scanId, 10);
      await recoverStuckScans(t.db, { stuckAfterMs: 5 * 60_000, maxAttempts: 3 });
    }
    expect(await getScan(t.db, scanId)).toMatchObject({ status: "failed", attempts: 3 });
  });
});

describe("dashboard queries", () => {
  it("lists showcased pages with their latest scan and their last successful score", async () => {
    await setShowcased(t.db, "https://example.com/", true);
    const first = await enqueueScan(t.db, "https://example.com/");
    await claimNextScan(t.db);
    await completeScan(t.db, first.scanId, outcome({ score: 70 }));
    const second = await enqueueScan(t.db, "https://example.com/"); // queued, not done yet

    const [page] = await listShowcasedPages(t.db);
    expect(page).toMatchObject({ url: "https://example.com/", latestScanId: second.scanId, latestStatus: "queued", lastScore: 70 });
  });

  it("returns a page's scans newest first", async () => {
    await setShowcased(t.db, "https://example.com/", true);
    const first = await enqueueScan(t.db, "https://example.com/");
    await claimNextScan(t.db);
    await failScan(t.db, first.scanId, "down");
    const second = await enqueueScan(t.db, "https://example.com/");
    const history = await getPageHistory(t.db, first.pageId);
    expect(history?.scans.map((s) => s.id)).toEqual([second.scanId, first.scanId]);
  });

  it("counts each finished scan's best-practice suggestions for the history table", async () => {
    await setShowcased(t.db, "https://example.com/", true);
    const first = await enqueueScan(t.db, "https://example.com/");
    await claimNextScan(t.db);
    const suggestion = { ruleId: "region", kind: "best-practice" as const, impact: "moderate" as const, help: "Landmarks", description: "d", helpUrl: "https://x/r", tags: ["best-practice"], elementCount: 2, examples: [] };
    await completeScan(t.db, first.scanId, outcome({ issues: [...outcome().issues, suggestion] }));
    const second = await enqueueScan(t.db, "https://example.com/"); // not done: no count yet

    const history = await getPageHistory(t.db, first.pageId);
    expect(history?.scans.map((s) => [s.id, s.suggestionCount])).toEqual([
      [second.scanId, null],
      [first.scanId, 1],
    ]);
  });

  it("recognises well-formed ids only", () => {
    expect(isUuid("197d18c4-c952-4a7c-99a4-2204ecfcb713")).toBe(true);
    expect(isUuid("1 OR 1=1")).toBe(false);
  });
});

/** Queues, claims and completes a scan: a finished result, as the worker would leave it. */
async function finishedScan(url: string, source: "visitor" | "owner") {
  const { scanId } = await enqueueScan(t.db, url, { source });
  await claimNextScan(t.db);
  await completeScan(t.db, scanId, outcome());
  return scanId;
}

describe("sharing results between visitors", () => {
  const TEN_MINUTES = 10 * 60_000;

  it("gives a second visitor the same scan while it is still waiting", async () => {
    const a = await enqueueScan(t.db, "https://example.com/", { source: "visitor" });
    const b = await enqueueScan(t.db, "https://example.com/", { source: "visitor" });
    expect(b).toMatchObject({ scanId: a.scanId, created: false });
  });

  it("gives a visitor a result that finished within the reuse window", async () => {
    const first = await finishedScan("https://example.com/", "visitor");
    const again = await enqueueScan(t.db, "https://example.com/", { source: "visitor", reuseResultWithinMs: TEN_MINUTES });
    expect(again).toMatchObject({ scanId: first, created: false });
  });

  it("scans again once the result is older than the window", async () => {
    const first = await finishedScan("https://example.com/", "visitor");
    await t.db.update(scans).set({ finishedAt: sql`now() - interval '11 minutes'` }).where(eq(scans.id, first));
    const again = await enqueueScan(t.db, "https://example.com/", { source: "visitor", reuseResultWithinMs: TEN_MINUTES });
    expect(again.created).toBe(true);
  });

  it("scans again when asked for a fresh result (no reuse window)", async () => {
    await finishedScan("https://example.com/", "visitor");
    const again = await enqueueScan(t.db, "https://example.com/", { source: "visitor" });
    expect(again.created).toBe(true);
  });

  it("never serves a failed scan as a shared result", async () => {
    const { scanId } = await enqueueScan(t.db, "https://example.com/", { source: "visitor" });
    await claimNextScan(t.db);
    await failScan(t.db, scanId, "down");
    const again = await enqueueScan(t.db, "https://example.com/", { source: "visitor", reuseResultWithinMs: TEN_MINUTES });
    expect(again.created).toBe(true);
  });

  it("never gives the owner a visitor's scan (the public history holds owner scans only)", async () => {
    const visitor = await enqueueScan(t.db, "https://example.com/", { source: "visitor" });
    const owner = await enqueueScan(t.db, "https://example.com/", { source: "owner" });
    expect(owner.scanId).not.toBe(visitor.scanId);
  });
});

describe("privacy of visitors' scans", () => {
  it("lists only showcased pages, and only from owner scans", async () => {
    await finishedScan("https://private.example/", "visitor");
    await setShowcased(t.db, "https://show.example/", true);
    await finishedScan("https://show.example/", "owner");
    await finishedScan("https://show-only-visitors.example/", "visitor");
    await setShowcased(t.db, "https://show-only-visitors.example/", true); // showcased, but no owner scan yet

    expect((await listShowcasedPages(t.db)).map((p) => p.url)).toEqual(["https://show.example/"]);
  });

  it("has no public history for a page that isn't showcased", async () => {
    await finishedScan("https://private.example/", "visitor");
    const scan = await getScan(t.db, (await enqueueScan(t.db, "https://private.example/", { source: "visitor" })).scanId);
    expect(scan?.showcased).toBe(false);
    expect(await getPageHistory(t.db, scan!.pageId)).toBeNull();
  });

  it("leaves visitors' scans out of a showcased page's history", async () => {
    const { pageId } = await setShowcased(t.db, "https://show.example/", true);
    const owner = await finishedScan("https://show.example/", "owner");
    await finishedScan("https://show.example/", "visitor");

    expect((await getPageHistory(t.db, pageId))?.scans.map((s) => s.id)).toEqual([owner]);
  });

  it("hides a page again when it is removed from the showcase", async () => {
    const { pageId } = await setShowcased(t.db, "https://show.example/", true);
    await setShowcased(t.db, "https://show.example/", false);
    expect(await getPageHistory(t.db, pageId)).toBeNull();
  });
});

describe("deleteExpiredData", () => {
  const age = (scanId: string, days: number) =>
    t.db.update(scans).set({ queuedAt: sql`now() - make_interval(days => ${days})` }).where(eq(scans.id, scanId));

  it("deletes visitors' results older than 30 days, with their issues and their now-empty page", async () => {
    const old = await finishedScan("https://private.example/", "visitor");
    await age(old, 31);

    expect(await deleteExpiredData(t.db)).toMatchObject({ scans: 1, pages: 1 });
    expect(await getScan(t.db, old)).toBeNull();
    const [left] = await t.db.select({ count: sql<number>`count(*)::int` }).from(issues);
    expect(left?.count).toBe(0);
  });

  it("keeps recent visitor results, owner scans, and scans still in progress", async () => {
    const recent = await finishedScan("https://a.example/", "visitor");
    await age(recent, 29);
    const owner = await finishedScan("https://b.example/", "owner");
    await age(owner, 400);
    const { scanId: waiting } = await enqueueScan(t.db, "https://c.example/", { source: "visitor" });
    await age(waiting, 31);

    expect(await deleteExpiredData(t.db)).toMatchObject({ scans: 0, pages: 0 });
    for (const id of [recent, owner, waiting]) expect(await getScan(t.db, id)).not.toBeNull();
  });

  it("keeps a page that still has other scans, and a showcased page even with none", async () => {
    const old = await finishedScan("https://shared.example/", "visitor");
    await age(old, 31);
    await finishedScan("https://shared.example/", "visitor"); // recent scan of the same page
    await setShowcased(t.db, "https://empty-showcase.example/", true);

    expect(await deleteExpiredData(t.db)).toMatchObject({ scans: 1, pages: 0 });
  });

  it("deletes rate-limit hashes older than a day", async () => {
    await t.db.insert(submissions).values([
      { visitorKey: "old", submittedAt: sql`now() - interval '25 hours'` },
      { visitorKey: "new" },
    ]);
    expect(await deleteExpiredData(t.db)).toMatchObject({ submissions: 1 });
  });
});

describe("deleteScan", () => {
  it("deletes one scan on request, with its issues and its page if nothing else uses it", async () => {
    const id = await finishedScan("https://private.example/", "visitor");
    expect(await deleteScan(t.db, id)).toBe(true);
    expect(await getScan(t.db, id)).toBeNull();
    const [left] = await t.db.select({ count: sql<number>`count(*)::int` }).from(issues);
    expect(left?.count).toBe(0);
    expect(await listShowcasedPages(t.db)).toEqual([]);
  });

  it("keeps a showcased page, and says when there was nothing to delete", async () => {
    const { pageId } = await setShowcased(t.db, "https://show.example/", true);
    const id = await finishedScan("https://show.example/", "owner");
    await deleteScan(t.db, id);
    expect(await getPageHistory(t.db, pageId)).not.toBeNull();
    expect(await deleteScan(t.db, id)).toBe(false);
  });
});
