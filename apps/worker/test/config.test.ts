import { describe, expect, it } from "vitest";
import { scanOptionsFromEnv } from "../src/scanner/config.js";

describe("scanOptionsFromEnv", () => {
  it("uses full checks by default", () => {
    expect(scanOptionsFromEnv({})).toEqual({});
  });
  it("refuses the development-only upstream proxy in production", () => {
    expect(() => scanOptionsFromEnv({ NODE_ENV: "production", SCAN_UPSTREAM_PROXY: "http://proxy:3128" })).toThrow(/development only/);
  });
});
