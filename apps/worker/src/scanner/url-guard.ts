import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { isBlockedAddress } from "./blocked-ranges.js";

// Decides whether a URL is safe for the scanner to open (SSRF protection).
//
// It is used in two places:
//   1. scan.ts, on the submitted URL before the browser opens anything, so
//      unsafe requests fail fast with a clear reason;
//   2. egress-proxy.ts, on EVERY connection the browser makes during the scan
//      (redirects, images, scripts, iframes, WebSockets).
//
// The key rule: check the IP addresses a hostname RESOLVES to, not the hostname
// text. "metadata.attacker.com" looks harmless but can resolve to 169.254.169.254.
// The proxy then connects to the exact address checked here, so a hostname
// can't change its answer between the check and the connection (DNS rebinding).

export type Resolver = (hostname: string) => Promise<string[]>;

export interface GuardOptions {
  /** How hostnames are turned into IP addresses. Tests pass a fake one. */
  resolve?: Resolver;
  /**
   * Addresses allowed despite being in a blocked range. Only the tests use this,
   * to scan pages served on 127.0.0.1. Production code never sets it.
   */
  allowAddresses?: readonly string[];
  /** Extra ports to allow besides 80 and 443. Test-only, like allowAddresses. */
  allowPorts?: readonly string[];
  /**
   * DEVELOPMENT ONLY. Send traffic through this outside proxy (e.g. a locked-down
   * dev sandbox's own proxy, where this machine has no DNS or direct internet).
   * That proxy looks hostnames up itself, so in this mode a hostname's IP
   * addresses can NOT be checked; only typed-in IP addresses are. See
   * scanner/config.ts, which refuses to use this in production.
   */
  upstreamProxy?: string;
}

export type GuardResult =
  | { allowed: true; url: URL; addresses: string[] }
  | { allowed: false; reason: string };

// Only the standard web ports. Allowing any port would let the scanner be used
// to probe other services (databases, admin panels) on public machines.
const ALLOWED_PORTS = new Set(["", "80", "443"]);

// Names that always mean "this machine" or an internal network, whatever DNS says.
const BLOCKED_HOST_SUFFIXES = ["localhost", ".localhost", ".local", ".internal", ".home.arpa"];

const systemResolver: Resolver = async (hostname) => {
  const results = await lookup(hostname, { all: true, verbatim: true });
  return results.map((r) => r.address);
};

export async function checkUrl(rawUrl: string, options: GuardOptions = {}): Promise<GuardResult> {
  const resolve = options.resolve ?? systemResolver;
  const allowAddresses = new Set(options.allowAddresses ?? []);

  let url: URL;
  try {
    // The URL parser also normalises tricks such as http://2130706433/ or
    // http://0x7f.1/ into their real form (127.0.0.1), so the checks below see it.
    url = new URL(rawUrl);
  } catch {
    return { allowed: false, reason: "Not a valid URL." };
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { allowed: false, reason: `Only http and https addresses can be scanned (got ${url.protocol}).` };
  }
  if (url.username || url.password) {
    return { allowed: false, reason: "Addresses containing a username or password are not accepted." };
  }
  if (!ALLOWED_PORTS.has(url.port) && !(options.allowPorts ?? []).includes(url.port)) {
    return { allowed: false, reason: `Only the standard web ports (80 and 443) are allowed (got ${url.port}).` };
  }

  // IPv6 literals arrive as "[::1]"; strip the brackets to get the address.
  const hostname = url.hostname.replace(/^\[(.*)\]$/, "$1").toLowerCase();
  if (!hostname) return { allowed: false, reason: "The address has no host name." };
  if (BLOCKED_HOST_SUFFIXES.some((s) => hostname === s.replace(/^\./, "") || hostname.endsWith(s))) {
    return { allowed: false, reason: "Local and internal host names cannot be scanned." };
  }

  let addresses: string[];
  if (isIP(hostname)) {
    addresses = [hostname];
  } else if (options.upstreamProxy) {
    // Dev-only mode: the upstream proxy resolves the name; we can't see the IPs.
    return { allowed: true, url, addresses: [] };
  } else {
    try {
      addresses = await resolve(hostname);
    } catch {
      return { allowed: false, reason: `Could not find the website "${hostname}" (DNS lookup failed).` };
    }
    if (addresses.length === 0) {
      return { allowed: false, reason: `Could not find the website "${hostname}" (no addresses).` };
    }
  }

  // If ANY address is internal, refuse: we can't control which one the browser picks.
  const blocked = addresses.find((a) => isBlockedAddress(a) && !allowAddresses.has(a));
  if (blocked) {
    return { allowed: false, reason: "This address points to a private or internal network and cannot be scanned." };
  }

  return { allowed: true, url, addresses };
}
