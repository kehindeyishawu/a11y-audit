import { request as httpRequest } from "node:http";
import { describe, expect, it } from "vitest";
import { startEgressProxy } from "../src/scanner/egress-proxy.js";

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
