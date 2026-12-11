// The worker service: `npm run worker` locally, its own container in production.
//
// On start it launches one headless Chromium (reused for every scan), connects
// to the database, and then checks the queue:
//   1. once at start-up  (work queued while it was down)
//   2. when the web app rings the doorbell (POST /wake), straight away
//   3. every few minutes as a safety net, in case a ring was missed
// All three call the same drain(), which handles one scan at a time.
//
// It also deletes expired data (visitors' results after 30 days) once at
// start-up and then once a day: see deleteExpiredData in the database package.

import { createDatabase, databaseUrlFromEnv, deleteExpiredData } from "@a11y-audit/db";
import type { Browser } from "playwright";
import { launchBrowser } from "./scanner/browser.ts";
import { scanOptionsFromEnv } from "./scanner/config.ts";
import { scanUrl } from "./scanner/scan.ts";
import { log } from "./worker/log.ts";
import { createQueueRunner } from "./worker/queue-runner.ts";
import { startWakeServer } from "./worker/wake-server.ts";

const PORT = Number(process.env.WORKER_PORT ?? 4000);
const SAFETY_NET_INTERVAL_MS = 5 * 60_000;
// Daily is plenty for a 30-day rule, and keeps database visits rare (Neon's
// free tier sleeps when idle; every query wakes it).
const CLEANUP_INTERVAL_MS = 24 * 60 * 60_000;

const scanOptions = scanOptionsFromEnv(); // throws early on unsafe settings
const database = createDatabase(databaseUrlFromEnv());
let browser: Browser = await launchBrowser();

/** If Chromium crashed, start a new one, so one bad page can't stop all future scans. */
async function getBrowser(): Promise<Browser> {
  if (!browser.isConnected()) {
    log.warn("browser was not running; starting a new one");
    browser = await launchBrowser();
  }
  return browser;
}

const runner = createQueueRunner({
  db: database.db,
  scan: async (url) => scanUrl(await getBrowser(), url, scanOptions),
  log,
});

async function cleanUp() {
  try {
    const deleted = await deleteExpiredData(database.db);
    log.info("expired data deleted", { ...deleted });
  } catch (error) {
    // Not urgent: log it and try again tomorrow; scanning carries on.
    log.error("clean-up failed", { error: String(error) });
  }
}

const server = await startWakeServer(PORT, () => void runner.drain());
const timer = setInterval(() => void runner.drain(), SAFETY_NET_INTERVAL_MS);
const cleanupTimer = setInterval(() => void cleanUp(), CLEANUP_INTERVAL_MS);
void cleanUp();
log.info("worker ready", { port: PORT, safetyNetMinutes: SAFETY_NET_INTERVAL_MS / 60_000 });
void runner.drain();

// Clean shutdown. Docker sends SIGTERM on `docker compose stop` and on deploys;
// Ctrl+C sends SIGINT. Finish the current scan instead of abandoning it
// half-way, then close everything so nothing is left hanging.
let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  log.info("shutting down", { signal });
  clearInterval(timer);
  clearInterval(cleanupTimer);
  server.close();
  await runner.idle();
  await browser.close();
  await database.close();
  log.info("stopped");
  process.exit(0);
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
