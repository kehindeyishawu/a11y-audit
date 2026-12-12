import { AxeBuilder } from "@axe-core/playwright";
import type { AxeResults, Result as AxeRuleResult } from "axe-core";
import type { Browser } from "playwright";
import { startEgressProxy, type EgressLimits } from "./egress-proxy.ts";
import { calculateScore, classifyRule } from "./score.ts";
import { IMPACTS, type Impact, type Issue, type ScanResult } from "./types.ts";
import { checkUrl, type GuardOptions } from "./url-guard.ts";

// Scans one web page for accessibility problems.
//
//   1. check the URL is safe to open (url-guard.ts), for a clear early error;
//   2. start an egress proxy (egress-proxy.ts) and open the page in a fresh,
//      isolated browser context whose EVERY connection goes through that proxy:
//      redirects, images, scripts, iframes, WebSockets. The proxy refuses
//      anything internal and connects only to addresses it has checked;
//   3. run axe-core on the loaded page;
//   4. turn axe's raw output into our smaller ScanResult shape.
//
// The browser itself is passed in rather than started here: launching Chromium
// takes about a second and a lot of memory, so the worker starts it once and
// reuses it, while every scan gets its own context (like a private window:
// no cookies or storage shared between scans).

export interface ScanOptions extends GuardOptions, EgressLimits {
  /** Give up on loading the page after this long (ms). */
  navigationTimeoutMs?: number;
  /** Stop the whole scan (loading + waiting + axe) after this long (ms). */
  maxScanMs?: number;
  /** Max examples kept per issue. */
  maxExamplesPerIssue?: number;
}

/** The URL was refused by the safety checks (never opened, or blocked mid-scan). */
export class ScanBlockedError extends Error {
  override name = "ScanBlockedError";
}

/** The page couldn't be loaded or analysed (timeout, site down, browser error). */
export class ScanFailedError extends Error {
  override name = "ScanFailedError";
}

// maxScanMs must stay well under the worker's "stuck scan" recovery time
// (5 minutes, queue-runner.ts), so a slow scan is stopped here, with a clear
// message, long before it could be mistaken for a crashed worker.
const DEFAULTS = { navigationTimeoutMs: 30_000, maxScanMs: 60_000, maxExamplesPerIssue: 5 };
const MAX_HTML_LENGTH = 300;

export async function scanUrl(browser: Browser, rawUrl: string, options: ScanOptions = {}): Promise<ScanResult> {
  const { navigationTimeoutMs, maxScanMs, maxExamplesPerIssue } = { ...DEFAULTS, ...options };
  const started = Date.now();

  // 1. Refuse unsafe URLs before the browser touches them.
  const verdict = await checkUrl(rawUrl, options);
  if (!verdict.allowed) throw new ScanBlockedError(verdict.reason);

  // 2. Every connection the browser makes in this scan goes through this proxy.
  const proxy = await startEgressProxy(options);
  const context = await browser.newContext({
    proxy: {
      server: proxy.url,
      // Chromium normally skips proxies for localhost and 127.0.0.1. "<-loopback>"
      // removes that exception, so those requests reach the proxy and get refused.
      // Playwright currently adds this by default for context proxies; it's set
      // explicitly so safety doesn't depend on a library default. The test
      // "never lets the browser reach localhost around the proxy" checks it.
      bypass: "<-loopback>",
    },
    serviceWorkers: "block", // fewer moving parts; scans don't need them
    acceptDownloads: false,
    viewport: { width: 1280, height: 800 },
  });

  // The overall time limit. Loading has its own timeout, but axe itself, or a
  // page that keeps the browser busy, could otherwise hold the worker's only
  // browser for ever. Closing the context stops everything running in it:
  // whatever step was in progress fails, and the catch below explains why.
  let timedOut = false;
  const deadline = setTimeout(() => {
    timedOut = true;
    context.close().catch(() => {});
  }, maxScanMs - (Date.now() - started));

  try {
    const page = await context.newPage();
    let response: Awaited<ReturnType<typeof page.goto>> = null;
    try {
      response = await page.goto(verdict.url.href, { waitUntil: "load", timeout: navigationTimeoutMs });
    } catch (error) {
      if (timedOut) throw error; // explained below
      const tooBig = proxy.limitExceeded();
      if (tooBig) throw new ScanFailedError(`The page is too big to scan: ${tooBig}.`);
      // If the proxy refused something, that's almost certainly why loading failed.
      const blocked = proxy.firstBlockedReason();
      if (blocked) throw new ScanBlockedError(`Blocked an unsafe address during the scan: ${blocked}`);
      throw new ScanFailedError(`The page could not be loaded: ${firstLine(error)}`);
    }
    // Past a size limit, the proxy cut the downloads, so the page may have
    // "loaded" with parts missing. Scoring half a page would be misleading.
    // (After loading, the limit just stops further downloads, e.g. a video.)
    const tooBig = proxy.limitExceeded();
    if (tooBig) throw new ScanFailedError(`The page is too big to scan: ${tooBig}.`);

    // A blocked redirect doesn't make loading fail: the browser just shows the
    // proxy's "403 Forbidden" answer. If that's where we ended up, report the
    // block instead of scanning the refusal page.
    if (proxy.wasBlocked(new URL(page.url()).hostname)) {
      throw new ScanBlockedError(`Blocked an unsafe address during the scan: ${proxy.firstBlockedReason()}`);
    }

    // An error page ("404 Not Found", "500 Server Error", a proxy's "403") is
    // not the page the user asked about: scoring it would be misleading.
    const status = response?.status() ?? 0;
    if (status >= 400) {
      throw new ScanFailedError(`The website answered with an error (HTTP ${status}) instead of the page.`);
    }

    // Many sites fade content in when the page loads. Measured mid-fade, white
    // text on a red button looks pink on pink, and axe reports a false contrast
    // failure (found scanning a real site; see docs/journal.md). So wait for
    // animations that have an end to finish, for up to 3 seconds. Endless
    // ones (spinners, marquees) are skipped: they would never finish.
    await page
      .evaluate(async (maxWaitMs) => {
        const finite = document.getAnimations().filter((a) => a.effect?.getComputedTiming().endTime !== Infinity);
        await Promise.race([
          Promise.allSettled(finite.map((a) => a.finished)),
          new Promise((resolve) => setTimeout(resolve, maxWaitMs)),
        ]);
      }, 3000)
      .catch(() => {}); // a page that navigates away mid-wait: just scan what's there

    // 3. Run axe-core.
    let axe: AxeResults;
    try {
      axe = await new AxeBuilder({ page }).analyze();
    } catch (error) {
      throw new ScanFailedError(`Accessibility analysis failed: ${firstLine(error)}`);
    }

    // 4. Convert to our shape.
    const issues = axe.violations
      .map((rule) => toIssue(rule, maxExamplesPerIssue))
      .sort((a, b) => IMPACTS.indexOf(a.impact) - IMPACTS.indexOf(b.impact) || b.elementCount - a.elementCount);

    const counts = Object.fromEntries(IMPACTS.map((i) => [i, 0])) as Record<Impact, number>;
    for (const issue of issues) if (issue.kind === "wcag") counts[issue.impact] += 1;

    return {
      requestedUrl: rawUrl,
      finalUrl: page.url(),
      pageTitle: (await page.title()).slice(0, 300),
      scannedAt: new Date(started).toISOString(),
      durationMs: Date.now() - started,
      score: calculateScore(issues),
      counts,
      issues,
      passedRuleCount: axe.passes.length,
      needsReviewRuleCount: axe.incomplete.length,
      axeVersion: axe.testEngine.version,
    };
  } catch (error) {
    if (timedOut) {
      throw new ScanFailedError(`The scan took longer than ${Math.round(maxScanMs / 1000)} seconds and was stopped.`);
    }
    throw error;
  } finally {
    clearTimeout(deadline);
    // Always clean up, even after an error, or memory leaks scan by scan.
    await context.close();
    await proxy.close();
  }
}

function toIssue(rule: AxeRuleResult, maxExamples: number): Issue {
  return {
    ruleId: rule.id,
    kind: classifyRule(rule.tags),
    // axe always sets impact on failed rules; "minor" is only a safe fallback.
    impact: (rule.impact ?? "minor") as Impact,
    help: rule.help,
    description: rule.description,
    helpUrl: rule.helpUrl,
    tags: rule.tags,
    elementCount: rule.nodes.length,
    examples: rule.nodes.slice(0, maxExamples).map((node) => ({
      selector: node.target.map(String).join(" "),
      html: node.html.length > MAX_HTML_LENGTH ? `${node.html.slice(0, MAX_HTML_LENGTH)}…` : node.html,
    })),
  };
}

function firstLine(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.split("\n")[0] ?? message;
}
