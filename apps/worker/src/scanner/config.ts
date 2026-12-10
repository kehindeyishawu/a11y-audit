import type { ScanOptions } from "./scan.js";

// Scanner settings that come from the environment.
//
// SCAN_UPSTREAM_PROXY (development only): send scan traffic through another
// proxy. Needed on development machines with no direct internet access, such
// as a locked-down sandbox where every connection must use its proxy. In that
// mode the scanner can't check which IP addresses a hostname points to (the
// other proxy does the lookup), so it is refused in production, where the
// full checks must always apply.
export function scanOptionsFromEnv(env: NodeJS.ProcessEnv = process.env): ScanOptions {
  const upstreamProxy = env.SCAN_UPSTREAM_PROXY?.trim();
  if (!upstreamProxy) return {};
  if (env.NODE_ENV === "production") {
    throw new Error("SCAN_UPSTREAM_PROXY is for development only and is not allowed when NODE_ENV=production.");
  }
  console.warn(
    `[scanner] Development mode: scan traffic goes through ${upstreamProxy}. ` +
      "Host names are not checked against private address ranges in this mode.",
  );
  return { upstreamProxy };
}
