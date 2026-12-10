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
};

export default nextConfig;
