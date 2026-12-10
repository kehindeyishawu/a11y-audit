import "server-only";

// Rings the worker's doorbell after a scan is queued. If the worker is down or
// busy, nothing is lost: the scan waits in the database and the worker's
// 5-minute safety-net check (or its start-up check) picks it up.
const WORKER_URL = process.env.WORKER_URL ?? "http://localhost:4000";

export async function wakeWorker(): Promise<void> {
  try {
    await fetch(`${WORKER_URL}/wake`, { method: "POST", signal: AbortSignal.timeout(2000) });
  } catch (error) {
    console.warn(JSON.stringify({ level: "warn", msg: "could not wake worker", error: String(error) }));
  }
}
