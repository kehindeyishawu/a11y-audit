import { claimNextScan, enqueueScan, getScan, type ScanOutcome } from "@a11y-audit/db";
import { createTestDatabase, type TestDatabase } from "@a11y-audit/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ScanBlockedError } from "../src/scanner/scan.ts";
import type { Logger } from "../src/worker/log.ts";
import { createQueueRunner } from "../src/worker/queue-runner.ts";

// The worker loop with a FAKE scanner (no browser) and a REAL database, to
// check the order of work, error handling and the "rang while busy" case.

let t: TestDatabase;
beforeAll(async () => {
  t = await createTestDatabase("a11y_audit_test_worker");
}, 30_000);
afterAll(async () => t?.close());
beforeEach(async () => t.reset());

const silentLog: Logger = { info() {}, warn() {}, error() {} };

const fakeResult = (url: string): ScanOutcome => ({
  finalUrl: url,
  pageTitle: "Fake",
  durationMs: 1,
  score: 90,
  counts: { critical: 1, serious: 0, moderate: 0, minor: 0 },
  passedRuleCount: 10,
  needsReviewRuleCount: 0,
  axeVersion: "test",
  issues: [{ ruleId: "image-alt", kind: "wcag", impact: "critical", help: "h", description: "d", helpUrl: "u", tags: [], elementCount: 1, examples: [] }],
});

describe("queue runner", () => {
  it("scans everything in the queue, oldest first, one at a time", async () => {
    const order: string[] = [];
    let concurrent = 0;
    let maxConcurrent = 0;
    const runner = createQueueRunner({
      db: t.db,
      log: silentLog,
      scan: async (url) => {
        order.push(url);
        maxConcurrent = Math.max(maxConcurrent, ++concurrent);
        await new Promise((r) => setTimeout(r, 10));
        concurrent--;
        return fakeResult(url);
      },
    });
    const ids = [];
    for (const name of ["a", "b", "c"]) ids.push((await enqueueScan(t.db, `https://${name}.example/`)).scanId);

    // Ring the doorbell three times at once, as a burst of submissions would.
    await Promise.all([runner.drain(), runner.drain(), runner.drain()]);

    expect(order).toEqual(["https://a.example/", "https://b.example/", "https://c.example/"]);
    expect(maxConcurrent).toBe(1);
    for (const id of ids) expect((await getScan(t.db, id))?.status).toBe("done");
  });

  it("picks up a scan submitted just after it found the queue empty", async () => {
    // The narrow gap: the worker asks "anything left?", gets "no", and in the
    // instant before its loop ends a new scan arrives and the doorbell rings.
    // The ring finds the worker still "busy", so it only leaves a note; the
    // loop must read that note and look once more, or the scan waits for the
    // 5-minute safety net. The fake claim() below creates exactly that moment.
    let late: string | undefined;
    const runner = createQueueRunner({
      db: t.db,
      log: silentLog,
      scan: async (url) => fakeResult(url),
      claim: async (db) => {
        const job = await claimNextScan(db);
        if (!job && !late) {
          late = (await enqueueScan(db, "https://late.example/")).scanId;
          void runner.drain(); // the doorbell, while the runner is still busy
        }
        return job;
      },
    });
    await enqueueScan(t.db, "https://first.example/");
    await runner.drain();
    await runner.idle();
    expect((await getScan(t.db, late!))?.status).toBe("done");
  });

  it("records a user-readable reason for expected failures", async () => {
    const runner = createQueueRunner({
      db: t.db,
      log: silentLog,
      scan: async () => {
        throw new ScanBlockedError("This address points to a private or internal network.");
      },
    });
    const { scanId } = await enqueueScan(t.db, "https://example.com/");
    await runner.drain();
    expect(await getScan(t.db, scanId)).toMatchObject({ status: "failed", error: "This address points to a private or internal network." });
  });

  it("hides internal error details from users but keeps going", async () => {
    let calls = 0;
    const runner = createQueueRunner({
      db: t.db,
      log: silentLog,
      scan: async (url) => {
        if (++calls === 1) throw new Error("TypeError: secret internal detail");
        return fakeResult(url);
      },
    });
    const first = await enqueueScan(t.db, "https://a.example/");
    const second = await enqueueScan(t.db, "https://b.example/");
    await runner.drain();
    expect(await getScan(t.db, first.scanId)).toMatchObject({ status: "failed", error: "The scan failed because of an internal error." });
    expect((await getScan(t.db, second.scanId))?.status).toBe("done");
  });
});
