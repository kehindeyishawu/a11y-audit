// Owner tool: choose which pages appear on the public dashboard.
//
//   npm run showcase -- add https://example.com/      show it, and queue a scan
//   npm run showcase -- remove https://example.com/   hide it (its scans are kept)
//   npm run showcase -- list                          what's showcased now
//
// Showcased pages are the only ones on the home page and the only ones with a
// public history. That history is made of owner scans (this command, and
// `npm run enqueue`), never visitors' scans, which stay private behind their
// own links.

import { createDatabase, databaseUrlFromEnv, enqueueScan, listShowcasedPages, setShowcased } from "@a11y-audit/db";

const [action, url] = process.argv.slice(2);
const usage = "Usage: npm run showcase -- add <url> | remove <url> | list";

const { db, close } = createDatabase(databaseUrlFromEnv(), { maxConnections: 1 });
try {
  if (action === "add" && url) {
    const page = await setShowcased(db, url, true);
    const { scanId } = await enqueueScan(db, page.url, { source: "owner" });
    console.log(`Showcased ${page.url}\nQueued a scan: ${scanId}`);
    // Ring the worker's doorbell; if it isn't running, the scan waits for it.
    await fetch(`http://localhost:${process.env.WORKER_PORT ?? 4000}/wake`, { method: "POST" }).catch(() =>
      console.log("Worker not reachable; the scan will run when it starts (npm run worker)."),
    );
  } else if (action === "remove" && url) {
    const page = await setShowcased(db, url, false);
    console.log(`Removed ${page.url} from the showcase. Its scans are kept, but no longer public.`);
  } else if (action === "list") {
    const pages = await listShowcasedPages(db);
    if (pages.length === 0) console.log("Nothing showcased yet.");
    for (const page of pages) console.log(`${String(page.lastScore ?? "–").padStart(3)}  ${page.url}`);
  } else {
    console.error(usage);
    process.exitCode = 2;
  }
} finally {
  await close();
}
