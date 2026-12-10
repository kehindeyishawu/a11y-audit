import { describe, expect, it } from "vitest";
import { checkUrl, type Resolver } from "../src/scanner/url-guard.ts";

// A fake DNS: tests decide what each hostname resolves to, so they never touch
// the real network and always behave the same.
const fakeDns: Record<string, string[]> = {
  "example.com": ["93.184.215.14"],
  "sneaky.example": ["169.254.169.254"], // innocent-looking name, metadata address
  "half-bad.example": ["93.184.215.14", "10.0.0.5"], // one public, one private
};
const resolve: Resolver = async (host) => {
  const found = fakeDns[host];
  if (!found) throw new Error("ENOTFOUND");
  return found;
};

async function reasonFor(url: string) {
  const result = await checkUrl(url, { resolve });
  return result.allowed ? null : result.reason;
}

describe("checkUrl", () => {
  it("allows an ordinary public website", async () => {
    const result = await checkUrl("https://example.com/page?x=1", { resolve });
    expect(result.allowed).toBe(true);
  });

  it.each([
    ["ftp://example.com/", /Only http and https/],
    ["file:///etc/passwd", /Only http and https/],
    ["javascript:alert(1)", /Only http and https/],
    ["not a url", /Not a valid URL/],
    ["https://user:secret@example.com/", /username or password/],
    ["https://example.com:8080/", /standard web ports/],
    ["http://localhost/", /Local and internal/],
    ["http://admin.localhost/", /Local and internal/],
    ["http://printer.local/", /Local and internal/],
    ["http://db.internal/", /Local and internal/],
    ["http://127.0.0.1/", /private or internal/],
    ["http://169.254.169.254/latest/meta-data/", /private or internal/],
    ["http://[::1]/", /private or internal/],
    ["http://2130706433/", /private or internal/], // 127.0.0.1 written as one number
    ["http://0x7f.1/", /private or internal/], // 127.0.0.1 in hex shorthand
    ["http://sneaky.example/", /private or internal/], // a name that resolves to the metadata address
    ["http://half-bad.example/", /private or internal/], // any internal address is enough to refuse
    ["http://does-not-exist.example/", /DNS lookup failed/],
  ])("refuses %s", async (url, expected) => {
    expect(await reasonFor(url)).toMatch(expected);
  });

  it("lets the tests allow one specific local address, and nothing else", async () => {
    const options = { resolve, allowAddresses: ["127.0.0.1"] };
    expect((await checkUrl("http://127.0.0.1/", options)).allowed).toBe(true);
    expect((await checkUrl("http://169.254.169.254/", options)).allowed).toBe(false);
  });
});

describe("checkUrl in development upstream-proxy mode", () => {
  const options = { upstreamProxy: "http://proxy.test:3128" };
  it("lets host names through for the upstream proxy to resolve", async () => {
    expect((await checkUrl("https://example.com/", options)).allowed).toBe(true);
  });
  it.each(["http://169.254.169.254/", "http://localhost/", "http://10.0.0.1/", "https://example.com:8080/"])(
    "still refuses %s",
    async (url) => {
      expect((await checkUrl(url, options)).allowed).toBe(false);
    },
  );
});
