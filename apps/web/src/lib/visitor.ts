import { createHmac } from "node:crypto";
import { isIPv4, isIPv6 } from "node:net";

// Who is submitting? Turns a request's headers into a "visitor key" for the
// rate limits. Plain functions with no Next.js imports, so they're easy to test.
// Background: docs/concepts/rate-limiting-and-client-ips.md
//
// 1. Find the visitor's IP address. The app never sees the network connection
//    itself (Next.js hides it), only headers, and a visitor can send ANY header,
//    including a fake X-Forwarded-For. So we read only the one header that our
//    own proxy controls, chosen by CLIENT_IP_SOURCE:
//      - "cloudfront": CloudFront-Viewer-Address, which CloudFront always
//        writes itself (overwriting any copy the visitor sent). Production.
//      - "x-forwarded-for": the LAST entry, the one added by the proxy closest
//        to us. Earlier entries may be made up by the visitor. Without a proxy,
//        Next.js fills this header from the connection, but only if the
//        visitor didn't send one, so it can be faked: development only.
// 2. Group addresses that belong to one visitor: one IPv6 home or phone
//    typically gets a whole /64 block (billions of addresses) and can switch
//    between them, so all of a /64 counts as one visitor.
// 3. Hash it with a secret (HMAC). The database stores only the hash: enough
//    to count submissions, useless for finding out who anyone is.

export type ClientIpSource = "cloudfront" | "x-forwarded-for";

/** Anything with a get(name) method, such as Next.js's headers(). */
interface HeaderReader {
  get(name: string): string | null;
}

/** The visitor's IP address, or null if the expected header is missing or malformed. */
export function clientIp(headers: HeaderReader, source: ClientIpSource): string | null {
  if (source === "cloudfront") {
    // "203.0.113.7:46532" or "2001:db8::1:46532": always address, colon, port.
    // IPv6 has no brackets here, so the port is simply after the LAST colon.
    const value = headers.get("cloudfront-viewer-address")?.trim();
    if (!value) return null;
    return validIp(value.slice(0, value.lastIndexOf(":")));
  }
  const entries = headers.get("x-forwarded-for")?.split(",") ?? [];
  return validIp(entries.at(-1)?.trim() ?? "");
}

function validIp(value: string): string | null {
  return isIPv4(value) || isIPv6(value) ? value : null;
}

/** The address block treated as one visitor: an IPv4 address, or an IPv6 /64. */
export function visitorNetwork(ip: string): string {
  if (isIPv4(ip)) return ip;
  // "::ffff:203.0.113.7" is an IPv4 address written as IPv6: treat it as IPv4.
  const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (mapped?.[1]) return mapped[1];
  return `${expandIPv6(ip).slice(0, 4).join(":")}::/64`;
}

/** "2001:db8::1" -> ["2001","0db8","0000",...,"0001"] (8 groups of 4 hex digits). */
function expandIPv6(ip: string): string[] {
  const [head = "", tail] = ip.toLowerCase().split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const missing = tail === undefined ? 0 : 8 - left.length - right.length;
  return [...left, ...Array<string>(missing).fill("0"), ...right].map((g) => g.padStart(4, "0"));
}

/**
 * The key stored in the database. Visitors whose address can't be read share
 * one key ("unknown"), so they're still limited, together.
 */
export function visitorKey(ip: string | null, secret: string): string {
  const network = ip ? visitorNetwork(ip) : "unknown";
  return createHmac("sha256", secret).update(network).digest("hex").slice(0, 32);
}

export interface SubmissionSettings {
  submissionsEnabled: boolean;
  ipSource: ClientIpSource;
  secret: string;
  perVisitorPerHour: number;
  perDay: number;
  maxQueued: number;
}

// Used only in development when RATE_LIMIT_SECRET isn't set. Production refuses it.
const DEV_SECRET = "development-only-rate-limit-secret";

/** Reads the limits from environment variables (see .env.example). */
export function submissionSettingsFromEnv(env: Record<string, string | undefined>): SubmissionSettings {
  const production = env.NODE_ENV === "production";

  const source = env.CLIENT_IP_SOURCE ?? (production ? undefined : "x-forwarded-for");
  if (source !== "cloudfront" && source !== "x-forwarded-for") {
    throw new Error(
      `CLIENT_IP_SOURCE must be "cloudfront" or "x-forwarded-for" (got ${JSON.stringify(source)}). ` +
        "In production it must be set on purpose: the wrong choice lets visitors fake their address.",
    );
  }

  const secret = env.RATE_LIMIT_SECRET ?? (production ? "" : DEV_SECRET);
  if (secret.length < 32 && secret !== DEV_SECRET) {
    throw new Error("RATE_LIMIT_SECRET must be at least 32 characters (e.g. the output of: openssl rand -hex 32).");
  }

  return {
    // Off unless explicitly "true": a fresh deployment starts closed.
    submissionsEnabled: production ? env.SUBMISSIONS_ENABLED === "true" : env.SUBMISSIONS_ENABLED !== "false",
    ipSource: source,
    secret,
    perVisitorPerHour: positiveInt(env, "SCAN_LIMIT_PER_VISITOR_PER_HOUR", 5),
    perDay: positiveInt(env, "SCAN_LIMIT_PER_DAY", 200),
    maxQueued: positiveInt(env, "SCAN_QUEUE_LIMIT", 20),
  };
}

function positiveInt(env: Record<string, string | undefined>, name: string, fallback: number): number {
  const raw = env[name];
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) throw new Error(`${name} must be a whole number of 1 or more (got "${raw}").`);
  return value;
}
