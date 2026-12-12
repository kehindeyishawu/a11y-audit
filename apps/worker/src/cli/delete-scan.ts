// Owner tool: delete one scan, e.g. when a visitor asks for their result to
// be removed (the privacy page offers this). Accepts the scan's id or its
// full link.
//
//   npm run delete-scan -- https://<site>/scans/9b556ff1-b066-4eae-8e0e-34442dd380d5

import { createDatabase, databaseUrlFromEnv, deleteScan, isUuid } from "@a11y-audit/db";

const input = process.argv[2] ?? "";
// The last part of a link like .../scans/<id>, or the id itself.
const scanId = input.split("/").filter(Boolean).at(-1) ?? "";
if (!isUuid(scanId)) {
  console.error("Usage: npm run delete-scan -- <scan link or id>");
  process.exit(2);
}

const { db, close } = createDatabase(databaseUrlFromEnv(), { maxConnections: 1 });
try {
  console.log((await deleteScan(db, scanId)) ? `Deleted scan ${scanId}.` : `No scan with id ${scanId} (already deleted?).`);
} finally {
  await close();
}
