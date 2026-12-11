// Owner tool: queue a scan from the terminal, ring the worker's doorbell and
// show the result. Does what the dashboard's "Scan" button does, but without
// the public submission limits (only someone with the database password can
// run it). Handy for debugging: if this works but the dashboard doesn't, the
// problem is in the web app, not the queue or the worker.
//
//   npm run enqueue -- https://example.com

import { createDatabase, databaseUrlFromEnv, enqueueScan, getScan } from "@a11y-audit/db";

const url = process.argv[2];
if (!url) {
  console.error("Usage: npm run enqueue -- <url>");
  process.exit(2);
}

const { db, close } = createDatabase(databaseUrlFromEnv(), { maxConnections: 1 });
try {
  const { scanId, created } = await enqueueScan(db, url, { source: "owner" });
  console.log(created ? `Queued scan ${scanId}` : `This page already has a scan waiting: ${scanId}`);

  // Ring the doorbell. If the worker isn't running, the scan simply waits in the queue.
  const workerUrl = `http://localhost:${process.env.WORKER_PORT ?? 4000}/wake`;
  await fetch(workerUrl, { method: "POST" }).catch(() =>
    console.log("Worker not reachable; the scan will run when it starts (npm run worker)."),
  );

  // Show progress until the scan finishes (what the dashboard will do, every 2 s).
  for (let i = 0; i < 60; i++) {
    const scan = await getScan(db, scanId);
    if (!scan || scan.status === "done" || scan.status === "failed") {
      if (scan?.status === "done") {
        const suggestions = scan.issues.filter((issue) => issue.kind === "best-practice").length;
        const failed = scan.issues.length - suggestions;
        console.log(
          `Done: score ${scan.score}/100, ${failed} failed WCAG ${failed === 1 ? "rule" : "rules"}, ` +
            `${suggestions} ${suggestions === 1 ? "suggestion" : "suggestions"}`,
        );
      } else {
        console.log(`Failed: ${scan?.error}`);
      }
      break;
    }
    process.stdout.write(`${scan.status}... `);
    await new Promise((r) => setTimeout(r, 2000));
  }
} finally {
  await close();
}
