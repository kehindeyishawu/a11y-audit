// Smoke test: is the whole app, as Docker Compose runs it, up and working?
//
// It talks to the running app from OUTSIDE the containers, the way a visitor
// does: a real headless browser on http://localhost:3000 (the published
// port). It checks that the main pages load, that a submission travels the
// whole chain (form -> queue -> worker -> result page), and runs axe on
// every page: the dashboard of an accessibility scanner must itself pass.
//
// Run it locally against `npm run app:up` (with SUBMISSIONS_ENABLED=true):
//   npm run smoke
// CI runs it in the "Docker smoke test" job (.github/workflows/ci.yml).
//
// No internet needed: the submitted address is one the scanner refuses by
// design (the cloud metadata address), so the scan "fails" within a second
// without contacting any website. That still exercises the real chain,
// including the SSRF guard.

import { AxeBuilder } from "@axe-core/playwright";
import { completeScan, createDatabase, scans, setShowcased } from "@a11y-audit/db";
import { eq } from "drizzle-orm";
import { chromium, type Page } from "playwright";

const BASE_URL = process.env.SMOKE_BASE_URL ?? "http://localhost:3000";
// The Compose database, published on this machine for development tools.
const DATABASE_URL = process.env.SMOKE_DATABASE_URL ?? "postgres://a11y:a11y@localhost:5432/a11y_audit";
const SHOWCASE_URL = "https://smoke-test.example/";
const BLOCKED_URL = "http://169.254.169.254/latest/meta-data/";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}`);
  if (!ok) failures++;
}

/** Runs axe on the page as it is now and reports any violation. */
async function checkAccessibility(page: Page, label: string): Promise<void> {
  const { violations } = await new AxeBuilder({ page }).analyze();
  check(violations.length === 0, `${label}: no accessibility violations`);
  for (const v of violations) console.log(`        ${v.impact}: ${v.id} (${v.nodes.length}x) ${v.help}`);
}

/** Opens a path, checks it answers 200, then runs axe on it. */
async function visit(page: Page, path: string, label: string): Promise<void> {
  const response = await page.goto(`${BASE_URL}${path}`);
  check(response?.status() === 200, `${label}: HTTP ${response?.status()}`);
  await checkAccessibility(page, label);
}

/**
 * Puts a showcased page with two finished owner scans in the database, so the
 * home page lists something and the history page draws a line. Uses the
 * app's own queue functions; the scans are created as "running" (never
 * "queued"), so the live worker can't pick them up.
 */
async function seedShowcasedPage(): Promise<string> {
  const { db, close } = createDatabase(DATABASE_URL, { maxConnections: 1 });
  try {
    const { pageId } = await setShowcased(db, SHOWCASE_URL, true);
    // Start from exactly two scans, even if an earlier run left some behind.
    await db.delete(scans).where(eq(scans.pageId, pageId));
    for (const [score, daysAgo] of [[72, 2], [91, 0]] as const) {
      const [scan] = await db.insert(scans).values({ pageId, source: "owner", status: "running" }).returning({ id: scans.id });
      if (!scan) throw new Error("Could not create a seed scan");
      await completeScan(db, scan.id, {
        finalUrl: SHOWCASE_URL,
        pageTitle: "Smoke test page",
        durationMs: 1000,
        score,
        counts: { critical: 0, serious: 1, moderate: 0, minor: 0 },
        passedRuleCount: 20,
        needsReviewRuleCount: 0,
        axeVersion: "seed",
        issues: [],
      });
      await db.update(scans).set({ finishedAt: new Date(Date.now() - daysAgo * 86_400_000) }).where(eq(scans.id, scan.id));
    }
    return pageId;
  } finally {
    await close();
  }
}

async function main(): Promise<void> {
  const pageId = await seedShowcasedPage();
  const browser = await chromium.launch();
  try {
    // axe needs the page to belong to a context (a separate browser profile).
    const context = await browser.newContext();
    const page = await context.newPage();

    await visit(page, "/", "home");
    check(await page.getByRole("link", { name: /smoke-test\.example/ }).count() > 0, "home: lists the showcased page");

    await visit(page, "/privacy", "privacy");

    await visit(page, `/pages/${pageId}`, "history");
    check(await page.locator(".chart svg circle").count() === 2, "history: chart shows both scans");

    // A submission, end to end: form -> queue -> worker -> result page.
    await page.goto(`${BASE_URL}/`);
    await page.getByLabel("Page address").fill(BLOCKED_URL);
    await page.getByRole("button", { name: "Scan page" }).click();
    await page.waitForURL(/\/scans\/[0-9a-f-]{36}$/, { timeout: 15_000 });
    // The result page refreshes itself until the worker has finished.
    await page.getByText("Status: Failed").waitFor({ timeout: 30_000 });
    check(await page.getByText(/private or internal network/).count() > 0, "result: blocked address refused (SSRF guard)");
    await checkAccessibility(page, "result");

    // Private results must not be indexed or leak their link (next.config.ts).
    const headers = (await page.request.get(page.url())).headers();
    check(headers["x-robots-tag"]?.includes("noindex") === true, "result: X-Robots-Tag noindex");
    check(headers["referrer-policy"] === "no-referrer", "result: Referrer-Policy no-referrer");
  } finally {
    await browser.close();
  }

  console.log(failures === 0 ? "\nSmoke test passed." : `\nSmoke test FAILED: ${failures} check(s).`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error("Smoke test could not run:", error);
  console.error("Is the app running? npm run app:up (with SUBMISSIONS_ENABLED=true in .env)");
  process.exit(1);
});
