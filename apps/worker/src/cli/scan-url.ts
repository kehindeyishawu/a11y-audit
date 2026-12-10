// Scan one URL from the terminal and print a readable summary. For trying the
// scanner by hand while developing; the real worker (M2b) takes jobs from the
// database instead.
//
//   npm run scan -- https://example.com
//   npm run scan -- https://example.com --json    (full result as JSON)

import { launchBrowser } from "../scanner/browser.ts";
import { scanOptionsFromEnv } from "../scanner/config.ts";
import { ScanBlockedError, scanUrl } from "../scanner/scan.ts";

const args = process.argv.slice(2);
const url = args.find((a) => !a.startsWith("--"));
const asJson = args.includes("--json");

if (!url) {
  console.error("Usage: npm run scan -- <url> [--json]");
  process.exit(2);
}

const browser = await launchBrowser();
try {
  const result = await scanUrl(browser, url, scanOptionsFromEnv());
  if (asJson) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(`\n${result.pageTitle || "(no title)"}  ${result.finalUrl}`);
    console.log(`Score ${result.score}/100   scanned in ${(result.durationMs / 1000).toFixed(1)}s   axe-core ${result.axeVersion}`);
    console.log(
      `Failed WCAG rules: ${result.counts.critical} critical, ${result.counts.serious} serious, ` +
        `${result.counts.moderate} moderate, ${result.counts.minor} minor. ` +
        `Passed: ${result.passedRuleCount}. Needs manual review: ${result.needsReviewRuleCount}.\n`,
    );
    for (const issue of result.issues) {
      const label = issue.kind === "wcag" ? issue.impact : `suggestion, ${issue.impact}`;
      console.log(`[${label}] ${issue.help} (${issue.elementCount} element${issue.elementCount === 1 ? "" : "s"})`);
      console.log(`    ${issue.helpUrl}`);
    }
  }
} catch (error) {
  const label = error instanceof ScanBlockedError ? "Refused" : "Failed";
  console.error(`${label}: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
} finally {
  await browser.close();
}
