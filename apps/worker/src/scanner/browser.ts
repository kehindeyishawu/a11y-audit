import { chromium, type Browser } from "playwright";

// Starts the headless Chromium the scanner uses.
//
// CHROMIUM_PATH (optional) points to a specific Chromium binary. Normally it's
// left unset and Playwright uses its own browser (in Docker, the official
// Playwright image provides it). It's useful on machines where the browser is
// installed somewhere non-standard.
export async function launchBrowser(): Promise<Browser> {
  return chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: [
      // Docker gives containers a tiny /dev/shm (shared memory). Chromium uses
      // it heavily and crashes when it runs out; this makes it use /tmp instead.
      "--disable-dev-shm-usage",
    ],
  });
}
