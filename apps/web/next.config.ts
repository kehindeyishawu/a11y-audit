import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The database package is shared TypeScript source (not pre-built), so Next
  // must compile it along with the app.
  transpilePackages: ["@a11y-audit/db"],
  // Builds a self-contained server folder for the Docker image in M3, so the
  // production image doesn't need the whole node_modules.
  output: "standalone",
  // Don't advertise the framework in every response ("X-Powered-By: Next.js").
  poweredByHeader: false,
  // Next.js can write an AGENTS.md with notes for AI coding tools; this
  // project's instructions already live in the root CLAUDE.md.
  agentRules: false,
  experimental: { agentUpgrade: false },
  async headers() {
    return [
      {
        // Every page: when someone follows a link from here to another site,
        // the browser normally tells that site which page they came from
        // (the "Referer" header), which would reveal a private result's link.
        // "no-referrer" sends nothing.
        source: "/:path*",
        headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
      },
      {
        // Scan results are private: ask search engines not to index them, even
        // if a link is posted somewhere public. (The page's own <meta robots>
        // says the same; the header also covers non-HTML responses.)
        source: "/scans/:path*",
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }],
      },
    ];
  },
};

export default nextConfig;
