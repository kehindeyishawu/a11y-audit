import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { launchBrowser } from "../src/scanner/browser.ts";
import { ScanBlockedError, ScanFailedError, scanUrl } from "../src/scanner/scan.ts";

// End-to-end tests with a real headless browser against pages served from this
// machine. The scanner normally refuses 127.0.0.1 (it's "the server itself"),
// so these tests explicitly allow that one address, and the test server's port,
// and nothing else.

const fixtures = new URL("./fixtures/", import.meta.url);
let server: Server;
let baseUrl: string;
let browser: Browser;
// Requests that must never reach the test server. If the browser ever went
// around the proxy, these counters would go up.
const forbiddenHits = { count: 0 };

beforeAll(async () => {
  server = createServer(async (req, res) => {
    if (req.url === "/redirect-to-metadata") {
      // An attack: a public-looking page that redirects to the cloud metadata service.
      res.writeHead(302, { Location: "http://169.254.169.254/latest/meta-data/" });
      return res.end();
    }
    if (req.url === "/fade-in") {
      // White on dark red is fine (about 7:1), but only once the 1-second fade-in has finished.
      res.writeHead(200, { "Content-Type": "text/html" });
      return res.end(
        '<!doctype html><html lang="en"><head><title>Fade</title><style>' +
          "@keyframes fade { from { opacity: 0.3 } to { opacity: 1 } }" +
          "a { animation: fade 1s ease-out both; color: #fff; background: #a3121d; padding: 8px }" +
          '</style></head><body><main><h1>Fade</h1><a href="#x">Get in touch</a></main></body></html>',
      );
    }
    if (req.url === "/missing") {
      res.writeHead(404, { "Content-Type": "text/html" });
      return res.end('<!doctype html><html lang="en"><head><title>Not found</title></head><body><main><h1>404</h1></main></body></html>');
    }
    if (req.url === "/freezes-after-load") {
      // Loads normally, then locks up the page's JavaScript for ever. The
      // loading timeout can't catch this: loading already succeeded.
      res.writeHead(200, { "Content-Type": "text/html" });
      return res.end(
        '<!doctype html><html lang="en"><head><title>Frozen</title></head><body><main><h1>Frozen</h1></main>' +
          '<script>addEventListener("load", () => setTimeout(() => { for (;;) {} }, 0))</script></body></html>',
      );
    }
    if (req.url === "/big-image.png") {
      res.writeHead(200, { "Content-Type": "image/png" });
      return res.end(Buffer.alloc(3 * 1024 * 1024));
    }
    if (req.url === "/heavy") {
      res.writeHead(200, { "Content-Type": "text/html" });
      return res.end(
        '<!doctype html><html lang="en"><head><title>Heavy</title></head><body><main><h1>Heavy</h1>' +
          '<img alt="A large picture" src="/big-image.png"></main></body></html>',
      );
    }
    if (req.url === "/should-never-be-hit") {
      forbiddenHits.count += 1;
      return res.writeHead(200).end("this should not happen");
    }
    if (req.url === "/image-from-localhost") {
      // "localhost" resolves to this very machine. Chromium normally sends
      // localhost requests directly, skipping any proxy, which would skip our checks.
      const port = (server.address() as AddressInfo).port;
      res.writeHead(200, { "Content-Type": "text/html" });
      return res.end(
        '<!doctype html><html lang="en"><head><title>Localhost probe</title></head><body><main><h1>Hi</h1>' +
          `<img alt="probe" src="http://localhost:${port}/should-never-be-hit"></main></body></html>`,
      );
    }
    if (req.url === "/image-from-internal") {
      // A page that tries to make the browser load something from a private address.
      res.writeHead(200, { "Content-Type": "text/html" });
      return res.end(
        '<!doctype html><html lang="en"><head><title>Probe</title></head><body><main><h1>Hi</h1>' +
          '<img alt="probe" src="http://10.0.0.1/secret.png"></main></body></html>',
      );
    }
    try {
      const file = await readFile(new URL(`.${req.url}`, fixtures));
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end(file);
    } catch {
      res.writeHead(404).end("not found");
    }
  });
  // Port 80 needs special permission on most machines, so the server listens on
  // a random port and the scans are told to allow it (allowPorts below).
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  browser = await launchBrowser();
}, 30_000);

afterAll(async () => {
  await browser?.close();
  await new Promise((resolve) => server?.close(resolve));
});

// Allow the local test server's address and port; everything else keeps the
// production rules.
const testOptions = () => ({
  allowAddresses: ["127.0.0.1"],
  allowPorts: [String((server.address() as AddressInfo).port)],
});

describe("scanUrl (real browser)", () => {
  it("finds the problems planted in a broken page", async () => {
    const result = await scanUrl(browser, `${baseUrl}/bad.html`, testOptions());
    const ruleIds = result.issues.map((i) => i.ruleId);

    expect(ruleIds).toEqual(expect.arrayContaining(["image-alt", "label", "button-name", "html-has-lang", "color-contrast"]));
    // Two images break the same rule: one issue, two elements.
    expect(result.issues.find((i) => i.ruleId === "image-alt")?.elementCount).toBe(2);
    expect(result.issues.find((i) => i.ruleId === "image-alt")?.kind).toBe("wcag");
    expect(result.score).toBeLessThan(100);
    expect(result.pageTitle).toBe("Bad page");
  }, 30_000);

  it("lists best-practice findings as suggestions without lowering the score", async () => {
    const result = await scanUrl(browser, `${baseUrl}/suggestions-only.html`, testOptions());
    expect(result.issues.map((i) => i.ruleId)).toEqual(expect.arrayContaining(["region", "landmark-one-main"]));
    expect(result.issues.every((i) => i.kind === "best-practice")).toBe(true);
    expect(result.score).toBe(100);
    expect(Object.values(result.counts).every((n) => n === 0)).toBe(true);
  }, 30_000);

  it("finds no failed rules on an accessible page", async () => {
    const result = await scanUrl(browser, `${baseUrl}/good.html`, testOptions());
    expect(result.issues).toEqual([]);
    expect(result.score).toBe(100);
    expect(result.passedRuleCount).toBeGreaterThan(0);
  }, 30_000);

  it("refuses to follow a redirect to the cloud metadata service", async () => {
    await expect(scanUrl(browser, `${baseUrl}/redirect-to-metadata`, testOptions())).rejects.toBeInstanceOf(
      ScanBlockedError,
    );
  }, 30_000);

  it("blocks requests to private addresses made by the page, but still scans it", async () => {
    const result = await scanUrl(browser, `${baseUrl}/image-from-internal`, testOptions());
    // The page itself was fine and was scanned; only the internal image request was refused.
    expect(result.pageTitle).toBe("Probe");
  }, 30_000);

  it("waits for fade-in animations before measuring colour contrast", async () => {
    const result = await scanUrl(browser, `${baseUrl}/fade-in`, testOptions());
    expect(result.issues.map((i) => i.ruleId)).not.toContain("color-contrast");
  }, 30_000);

  it("refuses to score an error page (404) as if it were the real page", async () => {
    await expect(scanUrl(browser, `${baseUrl}/missing`, testOptions())).rejects.toThrow(/HTTP 404/);
  }, 30_000);

  it("stops a scan that runs past the overall time limit, even after the page has loaded", async () => {
    const started = Date.now();
    const error = await scanUrl(browser, `${baseUrl}/freezes-after-load`, { ...testOptions(), maxScanMs: 3000 }).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(ScanFailedError);
    expect((error as Error).message).toMatch(/took longer than 3 seconds/);
    expect(Date.now() - started).toBeLessThan(10_000);
  }, 30_000);

  it("refuses to score a page that is over the download limit", async () => {
    const error = await scanUrl(browser, `${baseUrl}/heavy`, { ...testOptions(), maxDownloadBytes: 1024 * 1024 }).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(ScanFailedError);
    expect((error as Error).message).toMatch(/too big to scan: it downloaded more than 1 MB/);
  }, 30_000);

  it("never lets the browser reach localhost around the proxy", async () => {
    const result = await scanUrl(browser, `${baseUrl}/image-from-localhost`, testOptions());
    expect(result.pageTitle).toBe("Localhost probe");
    expect(forbiddenHits.count).toBe(0);
  }, 30_000);
});
