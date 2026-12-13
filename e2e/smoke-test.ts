// Smoke test: is the whole app, as Docker Compose runs it, up and working?
//
// It talks to the running app from OUTSIDE the containers, the way a visitor
// does: a real headless browser on http://localhost:3000 (the published
// port). It checks that the main pages load, that a submission travels the
// whole chain (form -> queue -> worker -> result page), and runs axe on
// every page, in light AND dark mode (the site follows the visitor's system
// setting, and each mode has its own colours): the dashboard of an
// accessibility scanner must itself pass.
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
import { type Browser, chromium, type Page } from "playwright";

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

// Two example findings for the seeded result page, so its "Problems found"
// and "Suggestions" lists (the busiest part of the site) have content.
const SEED_ISSUES = [
  {
    ruleId: "image-alt",
    kind: "wcag" as const,
    impact: "serious" as const,
    help: "Images must have alternative text",
    description: "Ensure <img> elements have alternative text",
    helpUrl: "https://dequeuniversity.com/rules/axe/4.14/image-alt",
    tags: ["wcag2a", "wcag111"],
    elementCount: 2,
    examples: [{ selector: "img.hero", html: '<img class="hero" src="hero.jpg">' }],
  },
  {
    ruleId: "region",
    kind: "best-practice" as const,
    impact: "moderate" as const,
    help: "All page content should be contained by landmarks",
    description: "Ensure all page content is contained by landmarks",
    helpUrl: "https://dequeuniversity.com/rules/axe/4.14/region",
    tags: ["best-practice"],
    elementCount: 1,
    examples: [{ selector: "div.banner", html: '<div class="banner">Sale</div>' }],
  },
];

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
async function seedShowcasedPage(): Promise<{ pageId: string; latestScanId: string }> {
  const { db, close } = createDatabase(DATABASE_URL, { maxConnections: 1 });
  try {
    const { pageId } = await setShowcased(db, SHOWCASE_URL, true);
    // Start from exactly two scans, even if an earlier run left some behind.
    await db.delete(scans).where(eq(scans.pageId, pageId));
    let latestScanId = "";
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
        // The latest scan gets example findings (see SEED_ISSUES).
        issues: daysAgo === 0 ? SEED_ISSUES : [],
      });
      await db.update(scans).set({ finishedAt: new Date(Date.now() - daysAgo * 86_400_000) }).where(eq(scans.id, scan.id));
      latestScanId = scan.id;
    }
    return { pageId, latestScanId };
  } finally {
    await close();
  }
}

/** Opens a fresh page in light or dark mode (like a visitor's system setting). */
async function openPage(browser: Browser, colorScheme: "light" | "dark"): Promise<Page> {
  // axe needs the page to belong to a context (a separate browser profile).
  const context = await browser.newContext({ colorScheme });
  return context.newPage();
}

/** A submission, end to end: form -> queue -> worker -> result page. Returns its address. */
async function submitBlockedAddress(page: Page): Promise<string> {
  await page.goto(`${BASE_URL}/`);
  await page.getByLabel("Page address").fill(BLOCKED_URL);
  await page.getByRole("button", { name: "Scan page" }).click();
  await page.waitForURL(/\/scans\/[0-9a-f-]{36}$/, { timeout: 15_000 });
  // The result page refreshes itself until the worker has finished.
  await page.getByText("Status: Failed").waitFor({ timeout: 30_000 });
  check(await page.getByText(/private or internal network/).count() > 0, "submission: blocked address refused (SSRF guard)");

  // Private results must not be indexed or leak their link (next.config.ts).
  const headers = (await page.request.get(page.url())).headers();
  check(headers["x-robots-tag"]?.includes("noindex") === true, "submission: X-Robots-Tag noindex");
  check(headers["referrer-policy"] === "no-referrer", "submission: Referrer-Policy no-referrer");
  return new URL(page.url()).pathname;
}

async function main(): Promise<void> {
  const { pageId, latestScanId } = await seedShowcasedPage();
  const browser = await chromium.launch();
  try {
    // Submit once (in light mode); the result page it creates is then
    // checked in both modes with the others.
    const failedResultPath = await submitBlockedAddress(await openPage(browser, "light"));

    for (const mode of ["light", "dark"] as const) {
      const page = await openPage(browser, mode);

      await visit(page, "/", `${mode} home`);
      check(await page.getByRole("link", { name: /smoke-test\.example/ }).count() > 0, `${mode} home: lists the showcased page`);

      await visit(page, "/privacy", `${mode} privacy`);

      await visit(page, `/pages/${pageId}`, `${mode} history`);
      check(await page.locator(".chart svg circle").count() === 2, `${mode} history: chart shows both scans`);

      // The full result page: score badge, problems and suggestions lists.
      await visit(page, `/scans/${latestScanId}`, `${mode} finished result`);
      check(await page.getByText("Images must have alternative text").count() > 0, `${mode} finished result: lists the problem`);
      check(await page.getByText("All page content should be contained by landmarks").count() > 0, `${mode} finished result: lists the suggestion`);

      await visit(page, failedResultPath, `${mode} failed result`);
    }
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
