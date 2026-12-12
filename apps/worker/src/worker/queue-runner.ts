import {
  claimNextScan,
  completeScan,
  failScan,
  recoverStuckScans,
  type ClaimedScan,
  type Db,
  type ScanOutcome,
} from "@a11y-audit/db";
import { ScanBlockedError, ScanFailedError } from "../scanner/scan.ts";
import type { Logger } from "./log.ts";

// The worker's main loop: take queued scans one at a time and run them until
// the queue is empty.
//
// It doesn't know about HTTP, timers or Chromium: main.ts decides WHEN to call
// drain() (doorbell, timer, start-up), and passes in the function that does
// the actual scan. That keeps this logic testable with a fake scanner.

export interface QueueRunnerOptions {
  db: Db;
  /** Runs one scan. In production: scanUrl with the shared browser. */
  scan: (url: string) => Promise<ScanOutcome>;
  log: Logger;
  /** A "running" scan older than this is assumed abandoned by a crashed worker. */
  stuckAfterMs?: number;
  /** Give up on a scan after this many abandoned attempts. */
  maxAttempts?: number;
  /** How to take the next job. Always claimNextScan, except in tests that need to hit an exact moment. */
  claim?: (db: Db) => Promise<ClaimedScan | null>;
}

export interface QueueRunner {
  /** Process queued scans until none are left. Safe to call at any time, as often as you like. */
  drain(): Promise<void>;
  /** Resolves once the current drain (if any) has finished. For clean shutdowns. */
  idle(): Promise<void>;
}

export function createQueueRunner(options: QueueRunnerOptions): QueueRunner {
  const { db, scan, log } = options;
  const stuckAfterMs = options.stuckAfterMs ?? 5 * 60_000;
  const maxAttempts = options.maxAttempts ?? 3;
  const claim = options.claim ?? claimNextScan;

  let running: Promise<void> | null = null;
  let calledAgainWhileRunning = false;

  async function processOne(job: { scanId: string; url: string; attempts: number }) {
    log.info("scan started", job);
    try {
      const result = await scan(job.url);
      await completeScan(db, job.scanId, result);
      log.info("scan done", { scanId: job.scanId, score: result.score, issues: result.issues.length, durationMs: result.durationMs });
    } catch (error) {
      // Expected failures (unsafe URL, site down) have messages written for users.
      // Anything else is a bug or a crash: log the details, show a generic message.
      const expected = error instanceof ScanBlockedError || error instanceof ScanFailedError;
      const reason = expected ? (error as Error).message : "The scan failed because of an internal error.";
      if (expected) log.warn("scan failed", { scanId: job.scanId, reason });
      else log.error("scan crashed", { scanId: job.scanId, error: error instanceof Error ? error.stack : String(error) });
      await failScan(db, job.scanId, reason);
    }
  }

  async function loop() {
    do {
      calledAgainWhileRunning = false;
      const recovered = await recoverStuckScans(db, { stuckAfterMs, maxAttempts });
      if (recovered.requeued || recovered.failed) log.warn("recovered stuck scans", recovered);

      // Take jobs one at a time until the queue is empty.
      for (;;) {
        const job = await claim(db);
        if (!job) break;
        await processOne(job);
      }
      // A doorbell ring that arrived mid-drain may mean a job was added after our
      // last claim found the queue empty. Go round once more to be sure.
    } while (calledAgainWhileRunning);
  }

  return {
    drain() {
      if (running) {
        // Already working: never run two loops at once (one scan at a time keeps
        // memory predictable on a small server). Just remember to look again.
        calledAgainWhileRunning = true;
        return running;
      }
      running = loop()
        .catch((error) => {
          // e.g. the database is unreachable. Log it; the next timer tick retries.
          log.error("queue check failed", { error: error instanceof Error ? error.message : String(error) });
        })
        .finally(() => {
          running = null;
        });
      return running;
    },
    idle: () => running ?? Promise.resolve(),
  };
}
