import { createServer, type Server } from "node:http";

// The worker's "doorbell": a tiny HTTP listener with one useful route.
//
//   POST /wake    "there may be new work": answers 202 at once, work starts in the background
//   GET  /health  "are you alive?": for Docker's health check and monitoring
//
// It is only reachable on the private Docker network (the web app calls
// http://worker:4000/wake). The port is never published to the internet, and
// a ring can do no harm anyway: it only makes the worker check the queue.
export function startWakeServer(port: number, onWake: () => void): Promise<Server> {
  const server = createServer((req, res) => {
    if (req.method === "POST" && req.url === "/wake") {
      onWake();
      return res.writeHead(202).end();
    }
    if (req.method === "GET" && req.url === "/health") {
      return res.writeHead(200, { "Content-Type": "text/plain" }).end("ok");
    }
    res.writeHead(404).end();
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject); // e.g. port already in use
    server.listen(port, () => resolve(server));
  });
}
