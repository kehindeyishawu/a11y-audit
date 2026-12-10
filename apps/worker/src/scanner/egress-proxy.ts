import { createServer, request as httpRequest, type IncomingMessage, type ServerResponse } from "node:http";
import { connect, type AddressInfo, type Socket } from "node:net";
import { isBlockedAddress } from "./blocked-ranges.js";
import { checkUrl, type GuardOptions } from "./url-guard.js";

// A small "egress proxy": a gatekeeper that ALL of the scanning browser's
// network traffic must pass through.
//
// Why it exists: checking requests from inside the browser (Playwright's
// route()) misses redirects. A page could answer "302, go to
// http://169.254.169.254/" and the browser would follow it without asking us.
// The tests caught exactly that (see docs/journal.md, 2026-12-10).
//
// How it works:
//   - The browser is told to send every request to this proxy (scan.ts).
//   - HTTPS: the browser asks "CONNECT example.com:443". We look up example.com
//     ourselves, check every address with the URL guard, then open a connection
//     to the exact IP we checked, and from then on just pass bytes through. The
//     encryption stays between the browser and the website; we never see inside.
//   - Plain HTTP: the browser sends the full URL to us; same check, then we
//     forward the request to the checked IP.
//   - Anything unsafe gets "403 Forbidden" and is never connected.
//
// Connecting to the IP we checked (not looking the name up a second time)
// also defeats DNS rebinding, where a name answers "public IP" to our check
// and "internal IP" a moment later.
//
// One proxy is started per scan, listening only on 127.0.0.1, and closed after.
//
// Development-only variant (options.upstreamProxy): instead of connecting to
// the checked IP, hand the connection to another proxy, for development
// machines that have no direct internet access. Hostname-to-IP checks are not
// possible in that mode; see config.ts.

export interface EgressProxy {
  /** Address to give the browser, e.g. http://127.0.0.1:41234 */
  url: string;
  /** Why the first refused connection was refused (null if none were). */
  firstBlockedReason(): string | null;
  /** True if the proxy refused connections to this host name during the scan. */
  wasBlocked(hostname: string): boolean;
  close(): Promise<void>;
}

export async function startEgressProxy(options: GuardOptions = {}): Promise<EgressProxy> {
  let firstBlocked: string | null = null;
  const blockedHosts = new Set<string>();
  const openSockets = new Set<Socket>();

  const upstream = options.upstreamProxy ? new URL(options.upstreamProxy) : null;

  /**
   * Check host:port and return where to connect: the checked IP, or (in
   * upstream mode) the host name for the upstream proxy to resolve. Null if refused.
   */
  async function vet(protocol: "http:" | "https:", host: string, port: string): Promise<string | null> {
    const verdict = await checkUrl(`${protocol}//${formatHost(host)}${port ? `:${port}` : ""}/`, options);
    if (!verdict.allowed) {
      firstBlocked ??= verdict.reason;
      blockedHosts.add(normaliseHost(host));
      return null;
    }
    if (upstream && verdict.addresses.length === 0) return normaliseHost(host);
    // checkUrl already refused if ANY address was internal; pick the first.
    // (The extra isBlockedAddress check is belt and braces.)
    const allowed = new Set(options.allowAddresses ?? []);
    return verdict.addresses.find((a) => !isBlockedAddress(a) || allowed.has(a)) ?? null;
  }

  // ----- Plain HTTP: the browser sends "GET http://host/path" to the proxy -----
  async function handleHttp(req: IncomingMessage, res: ServerResponse) {
    let target: URL;
    try {
      target = new URL(req.url ?? "");
    } catch {
      return res.writeHead(400).end("Bad request");
    }
    const ip = await vet("http:", target.hostname, target.port);
    if (!ip) return res.writeHead(403).end("Blocked by scanner safety rules");

    const headers = { ...req.headers };
    delete headers["proxy-connection"]; // meant for us, not the website
    const destination = upstream
      ? // Upstream mode: ask the other proxy for the full URL, as a browser would.
        { host: upstream.hostname, port: Number(upstream.port || 80), path: `http://${formatHost(ip)}${target.port ? `:${target.port}` : ""}${target.pathname}${target.search}` }
      : { host: ip, port: Number(target.port || 80), path: target.pathname + target.search };
    const forwarded = httpRequest(
      { ...destination, method: req.method, headers },
      (upstreamRes) => {
        res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers);
        upstreamRes.pipe(res);
      },
    );
    forwarded.on("error", () => (res.headersSent ? res.destroy() : res.writeHead(502).end("Upstream error")));
    req.pipe(forwarded);
  }

  // ----- HTTPS: the browser sends "CONNECT host:443" and then encrypted bytes -----
  async function handleConnect(req: IncomingMessage, clientSocket: Socket, head: Buffer) {
    track(clientSocket);
    const { host, port } = splitHostPort(req.url ?? "");
    const ip = host ? await vet("https:", host, port === "443" ? "" : port) : null;
    if (!ip) {
      clientSocket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
      return;
    }
    let remote: Socket;
    try {
      remote = upstream ? await connectViaUpstream(upstream, ip, port) : await connectDirect(ip, port);
    } catch {
      clientSocket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
      return;
    }
    track(remote);
    clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    if (head.length) remote.write(head);
    remote.pipe(clientSocket);
    clientSocket.pipe(remote);
    remote.on("error", () => clientSocket.destroy());
    clientSocket.on("error", () => remote.destroy());
  }

  function track(socket: Socket) {
    openSockets.add(socket);
    socket.on("close", () => openSockets.delete(socket));
  }

  const server = createServer((req, res) => void handleHttp(req, res));
  server.on("connect", (req, socket, head) => void handleConnect(req, socket as Socket, head));
  // Plain-HTTP WebSocket upgrades: the scan doesn't need them, so refuse.
  server.on("upgrade", (_req, socket) => socket.end("HTTP/1.1 403 Forbidden\r\n\r\n"));
  server.on("connection", (socket) => track(socket));

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${port}`,
    firstBlockedReason: () => firstBlocked,
    wasBlocked: (hostname) => blockedHosts.has(normaliseHost(hostname)),
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of openSockets) socket.destroy();
        server.close(() => resolve());
      }),
  };
}

/** Opens a TCP connection straight to the checked IP. */
function connectDirect(ip: string, port: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = connect(Number(port), ip, () => resolve(socket));
    socket.once("error", reject);
  });
}

/** Dev-only: asks the upstream proxy to open the tunnel ("CONNECT host:port"). */
function connectViaUpstream(proxy: URL, host: string, port: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: proxy.hostname, port: Number(proxy.port || 80), method: "CONNECT", path: `${formatHost(host)}:${port}` });
    req.on("connect", (res, socket) => {
      if (res.statusCode === 200) resolve(socket);
      else {
        socket.destroy();
        reject(new Error(`upstream proxy answered ${res.statusCode}`));
      }
    });
    req.on("error", reject);
    req.end();
  });
}

/** "example.com:443" -> { host: "example.com", port: "443" }; "[::1]:443" -> { host: "::1", ... } */
function splitHostPort(value: string): { host: string; port: string } {
  const match = /^\[?([^\]]*?)\]?:(\d+)$/.exec(value);
  return match ? { host: match[1] ?? "", port: match[2] ?? "" } : { host: "", port: "" };
}

function normaliseHost(host: string): string {
  return host.replace(/^\[(.*)\]$/, "$1").toLowerCase();
}

/** IPv6 addresses need brackets inside a URL: http://[::1]/ */
function formatHost(host: string): string {
  return host.includes(":") ? `[${host}]` : host;
}
