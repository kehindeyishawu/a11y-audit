import { createServer, request as httpRequest, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startEgressProxy } from "../src/scanner/egress-proxy.ts";

// Talks to the proxy directly, the way a browser would, to check its decisions
// without needing a browser.

/** Sends "GET http://target/" through the proxy and returns the status code. */
function getThroughProxy(proxyUrl: string, target: string): Promise<number> {
  const proxy = new URL(proxyUrl);
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: proxy.hostname, port: proxy.port, path: target, method: "GET" }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on("error", reject);
    req.end();
  });
}

/** Sends "CONNECT host:port" (what browsers do for HTTPS) and returns the status code. */
function connectThroughProxy(proxyUrl: string, hostPort: string): Promise<number> {
  const proxy = new URL(proxyUrl);
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: proxy.hostname, port: proxy.port, method: "CONNECT", path: hostPort });
    req.on("connect", (res, socket) => {
      socket.destroy();
      resolve(res.statusCode ?? 0);
    });
    req.on("error", reject);
    req.end();
  });
}

describe("egress proxy", () => {
  it.each([
    "http://169.254.169.254/latest/meta-data/",
    "http://10.0.0.1/",
    "http://localhost/",
    "http://[::1]/",
  ])("refuses plain HTTP to %s", async (target) => {
    const proxy = await startEgressProxy();
    try {
      expect(await getThroughProxy(proxy.url, target)).toBe(403);
      expect(proxy.firstBlockedReason()).not.toBeNull();
    } finally {
      await proxy.close();
    }
  });

  it.each(["169.254.169.254:443", "192.168.1.1:443", "localhost:443", "[::1]:443", "example.com:22"])(
    "refuses HTTPS tunnels (CONNECT) to %s",
    async (target) => {
      // A fake DNS keeps the test offline: example.com is "public", but port 22 is not allowed.
      const proxy = await startEgressProxy({ resolve: async () => ["93.184.215.14"] });
      try {
        expect(await connectThroughProxy(proxy.url, target)).toBe(403);
      } finally {
        await proxy.close();
      }
    },
  );

  it("records which hosts it refused", async () => {
    const proxy = await startEgressProxy();
    try {
      await getThroughProxy(proxy.url, "http://169.254.169.254/");
      expect(proxy.wasBlocked("169.254.169.254")).toBe(true);
      expect(proxy.wasBlocked("example.com")).toBe(false);
    } finally {
      await proxy.close();
    }
  });
});

describe("egress proxy size limits", () => {
  // A local "website" that sends 2 MB. The proxy is told to allow its address,
  // which normal scans never would.
  let site: Server;
  let siteUrl: string;
  let allow: { allowAddresses: string[]; allowPorts: string[] };
  beforeAll(async () => {
    site = createServer((_req, res) => res.end(Buffer.alloc(2 * 1024 * 1024)));
    await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
    const port = String((site.address() as AddressInfo).port);
    siteUrl = `http://127.0.0.1:${port}/`;
    allow = { allowAddresses: ["127.0.0.1"], allowPorts: [port] };
  });
  afterAll(() => new Promise((resolve) => site.close(resolve)));

  /** Downloads through the proxy; resolves with the bytes received before the end or a cut. */
  function download(proxyUrl: string): Promise<number> {
    const proxy = new URL(proxyUrl);
    return new Promise((resolve) => {
      let bytes = 0;
      const req = httpRequest({ host: proxy.hostname, port: proxy.port, path: siteUrl }, (res) => {
        res.on("data", (chunk: Buffer) => (bytes += chunk.length));
        res.on("end", () => resolve(bytes));
        res.on("error", () => resolve(bytes));
        res.on("close", () => resolve(bytes));
      });
      req.on("error", () => resolve(bytes));
      req.end();
    });
  }

  it("passes a download that fits the limit", async () => {
    const proxy = await startEgressProxy({ ...allow, maxDownloadBytes: 3 * 1024 * 1024 });
    try {
      expect(await download(proxy.url)).toBe(2 * 1024 * 1024);
      expect(proxy.limitExceeded()).toBeNull();
    } finally {
      await proxy.close();
    }
  });

  it("cuts the download off past the byte limit, and says why", async () => {
    const proxy = await startEgressProxy({ ...allow, maxDownloadBytes: 1024 * 1024 });
    try {
      expect(await download(proxy.url)).toBeLessThan(2 * 1024 * 1024);
      expect(proxy.limitExceeded()).toMatch(/downloaded more than 1 MB/);
    } finally {
      await proxy.close();
    }
  });

  it("refuses connections past the connection limit", async () => {
    const proxy = await startEgressProxy({ ...allow, maxConnections: 2 });
    try {
      expect(await getThroughProxy(proxy.url, siteUrl)).toBe(200);
      expect(await getThroughProxy(proxy.url, siteUrl)).toBe(200);
      expect(await getThroughProxy(proxy.url, siteUrl).catch(() => 0)).not.toBe(200);
      expect(proxy.limitExceeded()).toMatch(/more than 2 connections/);
    } finally {
      await proxy.close();
    }
  });
});
