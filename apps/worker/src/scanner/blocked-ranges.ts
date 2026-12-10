import { BlockList, isIP } from "node:net";

// Address ranges the scanner must never connect to.
//
// Why: the scanner opens URLs that strangers type in. Without this list, someone
// could ask it to open an address that only makes sense from *inside* our
// server: the cloud provider's metadata service (which hands out credentials),
// the server itself (localhost), or machines on a private network. That attack
// is called SSRF (see docs/concepts/ssrf-and-csrf.md).
//
// The list covers every range that isn't ordinary public internet: private
// networks, loopback, link-local (includes 169.254.169.254, the metadata
// service), carrier-grade NAT, documentation/test ranges, multicast and
// reserved space. Node's built-in BlockList does the matching.

const IPV4_RANGES: Array<[network: string, prefix: number, why: string]> = [
  ["0.0.0.0", 8, "'this network'; 0.0.0.0 can reach the local machine"],
  ["10.0.0.0", 8, "private network"],
  ["100.64.0.0", 10, "carrier-grade NAT (shared provider space)"],
  ["127.0.0.0", 8, "loopback: the server itself"],
  ["169.254.0.0", 16, "link-local, includes the cloud metadata service 169.254.169.254"],
  ["172.16.0.0", 12, "private network (also Docker's default networks)"],
  ["192.0.0.0", 24, "IETF protocol assignments"],
  ["192.0.2.0", 24, "documentation (TEST-NET-1)"],
  ["192.88.99.0", 24, "deprecated 6to4 relay"],
  ["192.168.0.0", 16, "private network"],
  ["198.18.0.0", 15, "network benchmarking"],
  ["198.51.100.0", 24, "documentation (TEST-NET-2)"],
  ["203.0.113.0", 24, "documentation (TEST-NET-3)"],
  ["224.0.0.0", 4, "multicast"],
  ["240.0.0.0", 4, "reserved, includes broadcast 255.255.255.255"],
];

const IPV6_RANGES: Array<[network: string, prefix: number, why: string]> = [
  ["::", 128, "unspecified address"],
  ["::1", 128, "loopback: the server itself"],
  ["64:ff9b::", 96, "NAT64: can embed (and so reach) an IPv4 address"],
  ["100::", 64, "discard-only"],
  ["2001:db8::", 32, "documentation"],
  ["fc00::", 7, "unique local (private) addresses"],
  ["fe80::", 10, "link-local"],
  ["fec0::", 10, "deprecated site-local"],
  ["ff00::", 8, "multicast"],
];

const blockList = new BlockList();
for (const [network, prefix] of IPV4_RANGES) blockList.addSubnet(network, prefix, "ipv4");
for (const [network, prefix] of IPV6_RANGES) blockList.addSubnet(network, prefix, "ipv6");

/**
 * IPv6 can carry an IPv4 address inside it ("IPv4-mapped", e.g. ::ffff:127.0.0.1).
 * Attackers use that form to sneak a blocked IPv4 address past checks that only
 * look at IPv6 rules, so we pull the IPv4 address out and check it as IPv4.
 */
function unwrapIpv4Mapped(address: string): string {
  const lower = address.toLowerCase();
  if (!lower.startsWith("::ffff:")) return address;
  const rest = lower.slice("::ffff:".length);
  if (isIP(rest) === 4) return rest; // dotted form: ::ffff:127.0.0.1
  // hex form: ::ffff:7f00:1  ->  127.0.0.1
  const parts = rest.split(":");
  if (parts.length !== 2) return address;
  const [hi, lo] = parts.map((p) => Number.parseInt(p, 16));
  if (hi === undefined || lo === undefined || Number.isNaN(hi) || Number.isNaN(lo)) return address;
  return [hi >> 8, hi & 0xff, lo >> 8, lo & 0xff].join(".");
}

/** True if the scanner must not connect to this IP address. Anything that isn't a valid IP counts as blocked. */
export function isBlockedAddress(address: string): boolean {
  const normalised = unwrapIpv4Mapped(address);
  const family = isIP(normalised);
  if (family === 4) return blockList.check(normalised, "ipv4");
  if (family === 6) return blockList.check(normalised, "ipv6");
  return true; // not an IP address at all: refuse rather than guess
}
