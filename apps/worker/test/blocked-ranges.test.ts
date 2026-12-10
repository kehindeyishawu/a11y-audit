import { describe, expect, it } from "vitest";
import { isBlockedAddress } from "../src/scanner/blocked-ranges.js";

describe("isBlockedAddress", () => {
  it.each([
    ["127.0.0.1", "loopback"],
    ["169.254.169.254", "cloud metadata service"],
    ["10.1.2.3", "private network"],
    ["172.17.0.1", "Docker's default bridge"],
    ["192.168.1.1", "home router"],
    ["100.64.0.1", "carrier-grade NAT"],
    ["0.0.0.0", "this host"],
    ["255.255.255.255", "broadcast"],
    ["::1", "IPv6 loopback"],
    ["fd00::1", "IPv6 private"],
    ["fe80::1", "IPv6 link-local"],
    ["::ffff:127.0.0.1", "IPv4-mapped loopback (dotted)"],
    ["::ffff:a9fe:a9fe", "IPv4-mapped metadata address (hex form of 169.254.169.254)"],
    ["64:ff9b::a9fe:a9fe", "NAT64 form of the metadata address"],
    ["not-an-ip", "anything that isn't an IP address"],
  ])("blocks %s (%s)", (address) => {
    expect(isBlockedAddress(address)).toBe(true);
  });

  it.each([
    ["93.184.215.14", "a public IPv4 address"],
    ["1.1.1.1", "a public DNS server"],
    ["2606:4700:4700::1111", "a public IPv6 address"],
    ["::ffff:1.1.1.1", "IPv4-mapped public address"],
  ])("allows %s (%s)", (address) => {
    expect(isBlockedAddress(address)).toBe(false);
  });
});
