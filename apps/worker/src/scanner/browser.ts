import { createHash, X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import { chromium, type Browser } from "playwright";

// Starts the headless Chromium the scanner uses.
//
// CHROMIUM_PATH (optional) points to a specific Chromium binary. Normally it's
// left unset and Playwright uses its own browser (in Docker, the official
// Playwright image provides it).
//
// SCAN_TRUSTED_PROXY_CA (development only) is the path to a proxy's certificate
// authority. Goes with SCAN_UPSTREAM_PROXY (see config.ts) when the development
// machine's proxy decrypts and re-encrypts HTTPS with its own certificate.
// Chromium is told to accept certificates signed by THAT key only; every other
// certificate is still checked normally.
export async function launchBrowser(env: NodeJS.ProcessEnv = process.env): Promise<Browser> {
  const args = [
    // Docker gives containers a tiny /dev/shm (shared memory). Chromium uses
    // it heavily and crashes when it runs out; this makes it use /tmp instead.
    "--disable-dev-shm-usage",
  ];

  const caPath = env.SCAN_TRUSTED_PROXY_CA?.trim();
  if (caPath) {
    if (env.NODE_ENV === "production") {
      throw new Error("SCAN_TRUSTED_PROXY_CA is for development only and is not allowed when NODE_ENV=production.");
    }
    args.push(`--ignore-certificate-errors-spki-list=${spkiHash(readFileSync(caPath, "utf8"))}`);
  }

  return chromium.launch({
    headless: true,
    executablePath: env.CHROMIUM_PATH || undefined,
    args,
  });
}

/** The SHA-256 hash of a certificate's public key, base64: the format Chromium expects. */
export function spkiHash(pem: string): string {
  const publicKeyDer = new X509Certificate(pem).publicKey.export({ type: "spki", format: "der" });
  return createHash("sha256").update(publicKeyDer).digest("base64");
}
