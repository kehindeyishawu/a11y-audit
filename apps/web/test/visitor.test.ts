import { describe, expect, it } from "vitest";
import { clientIp, submissionSettingsFromEnv, visitorKey, visitorNetwork } from "../src/lib/visitor.ts";

const headers = (values: Record<string, string>) => new Headers(values);

describe("clientIp", () => {
  it("reads CloudFront's header, dropping the port (IPv4 and IPv6)", () => {
    expect(clientIp(headers({ "cloudfront-viewer-address": "203.0.113.7:46532" }), "cloudfront")).toBe("203.0.113.7");
    expect(clientIp(headers({ "cloudfront-viewer-address": "2001:db8::1:46532" }), "cloudfront")).toBe("2001:db8::1");
  });

  it("ignores a made-up X-Forwarded-For when CloudFront is the source", () => {
    const h = headers({ "x-forwarded-for": "1.2.3.4", "cloudfront-viewer-address": "203.0.113.7:46532" });
    expect(clientIp(h, "cloudfront")).toBe("203.0.113.7");
  });

  it("takes the LAST X-Forwarded-For entry: earlier ones may come from the visitor", () => {
    expect(clientIp(headers({ "x-forwarded-for": "1.2.3.4, 203.0.113.7" }), "x-forwarded-for")).toBe("203.0.113.7");
  });

  it("returns null for a missing or malformed header", () => {
    expect(clientIp(headers({}), "cloudfront")).toBeNull();
    expect(clientIp(headers({ "x-forwarded-for": "not-an-ip" }), "x-forwarded-for")).toBeNull();
  });
});

describe("visitorNetwork", () => {
  it("keeps IPv4 addresses whole", () => {
    expect(visitorNetwork("203.0.113.7")).toBe("203.0.113.7");
  });

  it("groups IPv6 addresses by /64, however they're written", () => {
    expect(visitorNetwork("2001:db8:0:1::1")).toBe("2001:0db8:0000:0001::/64");
    expect(visitorNetwork("2001:DB8:0:1:ffff:1:2:3")).toBe("2001:0db8:0000:0001::/64");
  });

  it("treats IPv4 written as IPv6 as the IPv4 address", () => {
    expect(visitorNetwork("::ffff:203.0.113.7")).toBe("203.0.113.7");
  });
});

describe("visitorKey", () => {
  it("is the same for one visitor, different for another, and never contains the address", () => {
    const a1 = visitorKey("2001:db8:0:1::1", "s".repeat(32));
    const a2 = visitorKey("2001:db8:0:1::99", "s".repeat(32));
    const b = visitorKey("2001:db8:0:2::1", "s".repeat(32));
    expect(a1).toBe(a2);
    expect(a1).not.toBe(b);
    expect(a1).not.toContain("2001");
  });

  it("changes completely with the secret", () => {
    expect(visitorKey("203.0.113.7", "a".repeat(32))).not.toBe(visitorKey("203.0.113.7", "b".repeat(32)));
  });

  it("gives visitors without a readable address one shared key, so they're still limited", () => {
    expect(visitorKey(null, "s".repeat(32))).toBe(visitorKey(null, "s".repeat(32)));
  });
});

describe("submissionSettingsFromEnv", () => {
  const prod = { NODE_ENV: "production", CLIENT_IP_SOURCE: "cloudfront", RATE_LIMIT_SECRET: "x".repeat(32) };

  it("has working defaults for development", () => {
    expect(submissionSettingsFromEnv({})).toMatchObject({
      submissionsEnabled: true,
      ipSource: "x-forwarded-for",
      perVisitorPerHour: 5,
      perDay: 200,
      maxQueued: 20,
    });
  });

  it("starts production with submissions off until switched on", () => {
    expect(submissionSettingsFromEnv(prod).submissionsEnabled).toBe(false);
    expect(submissionSettingsFromEnv({ ...prod, SUBMISSIONS_ENABLED: "true" }).submissionsEnabled).toBe(true);
  });

  it("refuses to run production without a deliberate IP source and a real secret", () => {
    expect(() => submissionSettingsFromEnv({ ...prod, CLIENT_IP_SOURCE: undefined })).toThrow(/CLIENT_IP_SOURCE/);
    expect(() => submissionSettingsFromEnv({ ...prod, RATE_LIMIT_SECRET: undefined })).toThrow(/RATE_LIMIT_SECRET/);
    expect(() => submissionSettingsFromEnv({ ...prod, RATE_LIMIT_SECRET: "short" })).toThrow(/RATE_LIMIT_SECRET/);
  });

  it("rejects nonsense limits instead of silently ignoring them", () => {
    expect(() => submissionSettingsFromEnv({ SCAN_LIMIT_PER_DAY: "lots" })).toThrow(/SCAN_LIMIT_PER_DAY/);
    expect(() => submissionSettingsFromEnv({ SCAN_QUEUE_LIMIT: "0" })).toThrow(/SCAN_QUEUE_LIMIT/);
  });
});
