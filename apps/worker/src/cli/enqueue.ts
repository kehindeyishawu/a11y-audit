// Queue a scan from the terminal and ring the worker's doorbell, standing in
// for the dashboard's "Scan" button until M2c builds it.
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
  const { scanId, created } = await enqueueScan(db, url);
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
        console.log(`Done: score ${scan.score}/100, ${scan.issues.length - suggestions} failed WCAG rules, ${suggestions} suggestions`);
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
