import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { enqueueScan, scans, SubmissionLimitError, submissions, type SubmissionLimits } from "../src/index.ts";
import { createTestDatabase, type TestDatabase } from "../src/testing.ts";

// The public-submission limits, against a real PostgreSQL: the "exactly N even
// when submitted at the same moment" guarantee depends on real locking.

let t: TestDatabase;
beforeAll(async () => {
  t = await createTestDatabase("a11y_audit_test_limits");
}, 30_000);
afterAll(async () => t?.close());
beforeEach(async () => t.reset());

const limits = (overrides: Partial<SubmissionLimits> = {}): SubmissionLimits => ({
  visitorKey: "visitor-a",
  perVisitorPerHour: 3,
  perDay: 100,
  maxQueued: 100,
  ...overrides,
});

/** Submits and returns "ok" or the limit's reason, for compact assertions. */
async function submit(url: string, l: SubmissionLimits) {
  try {
    await enqueueScan(t.db, url, { source: "visitor", limits: l });
    return "ok";
  } catch (error) {
    if (error instanceof SubmissionLimitError) return error.reason;
    throw error;
  }
}

/** Marks every scan finished, so the queue limit stays out of the way. */
const finishAll = () => t.db.update(scans).set({ status: "done" });

describe("per-visitor hourly limit", () => {
  it("refuses a visitor's next new scan once they reach the limit, and says when to retry", async () => {
    for (const n of [1, 2, 3]) expect(await submit(`https://example.com/${n}`, limits())).toBe("ok");

    const error = await enqueueScan(t.db, "https://example.com/4", { source: "visitor", limits: limits() }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SubmissionLimitError);
    expect((error as SubmissionLimitError).reason).toBe("visitor-limit");
    expect((error as SubmissionLimitError).message).toMatch(/try again in (60|59) minutes/);
  });

  it("limits each visitor separately", async () => {
    for (const n of [1, 2, 3]) await submit(`https://example.com/${n}`, limits());
    expect(await submit("https://example.com/4", limits({ visitorKey: "visitor-b" }))).toBe("ok");
  });

  it("doesn't count resubmitting a page that is already waiting (no new work)", async () => {
    for (let i = 0; i < 5; i++) expect(await submit("https://example.com/", limits())).toBe("ok");
    const [row] = await t.db.select({ count: sql<number>`count(*)::int` }).from(submissions);
    expect(row?.count).toBe(1);
  });

  it("forgets submissions older than an hour", async () => {
    for (const n of [1, 2, 3]) await submit(`https://example.com/${n}`, limits());
    await t.db.update(submissions).set({ submittedAt: sql`now() - interval '61 minutes'` });
    expect(await submit("https://example.com/4", limits())).toBe("ok");
  });

  it("deletes visitor hashes after a day", async () => {
    await submit("https://example.com/1", limits());
    await t.db.update(submissions).set({ submittedAt: sql`now() - interval '25 hours'` });
    await submit("https://example.com/2", limits()); // any limited submission tidies up

    const rows = await t.db.select({ at: submissions.submittedAt }).from(submissions);
    expect(rows).toHaveLength(1);
  });
});

describe("global limits", () => {
  it("refuses everyone once the daily total is reached", async () => {
    expect(await submit("https://example.com/1", limits({ perDay: 2, visitorKey: "a" }))).toBe("ok");
    expect(await submit("https://example.com/2", limits({ perDay: 2, visitorKey: "b" }))).toBe("ok");
    expect(await submit("https://example.com/3", limits({ perDay: 2, visitorKey: "c" }))).toBe("daily-limit");
  });

  it("refuses new scans while the queue is full, and accepts them again once it drains", async () => {
    const l = limits({ maxQueued: 2 });
    await submit("https://example.com/1", l);
    await submit("https://example.com/2", l);
    expect(await submit("https://example.com/3", l)).toBe("queue-full");

    await finishAll();
    expect(await submit("https://example.com/3", l)).toBe("ok");
  });

  it("doesn't limit owner tools, which pass no limits", async () => {
    for (let n = 0; n < 5; n++) await enqueueScan(t.db, `https://example.com/${n}`);
    const [row] = await t.db.select({ count: sql<number>`count(*)::int` }).from(scans);
    expect(row?.count).toBe(5);
  });
});

describe("simultaneous submissions", () => {
  it("lets exactly the allowed number through, even when they arrive at the same moment", async () => {
    // 10 different pages from one visitor at once, limit 3. Without the lock
    // in enqueueScan, several would count "2 of 3" at the same time and all get in.
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, n) => submit(`https://example.com/${n}`, limits())),
    );
    expect(results.filter((r) => r === "ok")).toHaveLength(3);
    expect(results.filter((r) => r === "visitor-limit")).toHaveLength(7);
  });
});
