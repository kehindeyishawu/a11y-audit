# Rate limiting and client IP addresses

## The core idea

A rate limit caps how much one visitor, or everyone together, can ask a service to do in a period of time. It protects whatever is expensive (here, a headless browser that takes 5 to 30 seconds per scan) from being used up by one person, a bot, or a mistake.

To limit "one visitor", the server has to recognise the same visitor again. Without accounts, the only thing every request has is the **IP address** it came from. That works reasonably well, but it is not an identity.

**Trade-off:** strict per-visitor limits stop abuse but also block innocent people who share an address. Generous ones are fair, but someone with many addresses can get around them. The usual answer is generous per-visitor limits **plus** global caps that hold whatever happens.

## Where the IP address comes from

- **The connection itself.** Every TCP connection has a source address, at the network level below HTTP. This can't be faked in a way that still gets a reply back. In Node it is `socket.remoteAddress`.
- **Behind a proxy, the connection comes from the proxy.** With CloudFront (or any CDN or load balancer) in front, the server's connections all come from CloudFront. The visitor's real address is passed on **in a header**.
- **Headers can be written by anyone.** A visitor can send `X-Forwarded-For: 1.2.3.4` themselves. A proxy that follows the convention **adds** the real address to the end of the list, so only the **last** entry (the one written by the proxy next to us) is trustworthy.
- **CloudFront-Viewer-Address** is a header CloudFront writes itself, replacing any copy the visitor sent. It holds the address and port: `203.0.113.7:46532`.
- **A header is only as trustworthy as the path.** If the server also accepts connections that don't come through the proxy, an attacker can connect directly and write the header themselves. So the server's firewall must accept only the proxy (for CloudFront: AWS's managed prefix list in the security group), ideally plus a secret header that only our CloudFront adds.

Found while building this: Next.js fills `X-Forwarded-For` from the connection **only if the request doesn't already have one** (`??=` in its server code). Without a proxy in front, a visitor's fake header is kept. So the app must be told which header to trust; it can't safely guess.

## Vocabulary

- **Rolling window:** "5 in the last 60 minutes", measured back from now. Fairer than a fixed window ("5 per clock hour"), where someone can send 5 at 10:59 and 5 more at 11:00.
- **Token bucket / leaky bucket:** other common algorithms that allow short bursts then a steady rate. Overkill at this scale.
- **HTTP 429 Too Many Requests:** the standard status for a rate-limited request, often with a `Retry-After` header.
- **Carrier-grade NAT (CGNAT):** mobile networks and some ISPs put many customers behind one public IPv4 address.
- **/64:** in IPv6, one home or phone normally gets a whole block of 2^64 addresses, the first 64 bits being fixed. Counting single IPv6 addresses would let one visitor rotate through billions of them.
- **HMAC:** a hash made with a secret key. Without the key, nobody can work back to the input or check a guess.
- **Advisory lock:** a lock in PostgreSQL that the application names with a number, not tied to any row. Used to make some transactions take turns.

## Layers where limits can live

1. **Edge / CDN** (CloudFront with AWS WAF rate rules, Cloudflare): stops floods before they reach the server. WAF costs money on AWS.
2. **Reverse proxy** (nginx `limit_req`): per-IP request rate, cheap, but knows nothing about the app.
3. **Application** (this project): understands the actual expensive thing, "a new scan", and can give a helpful message.
4. **Global caps:** a ceiling on total work regardless of who asks. The last line of defence.

## Common patterns

- Count in the database you already have (fine at small scale), or in Redis (fast counters with expiry, for high traffic).
- Do the count and the insert in one transaction, and serialise them, or two requests at the same moment both see "under the limit".
- Store a hash, not the IP, and delete it once no limit needs it.
- Don't count requests that cost nothing (here: resubmitting a page that is already queued).

## Questions to ask

- What is the expensive resource, and what exactly should be counted?
- Which header carries the real client address, who writes it, and can anything reach the server without going through that proxy?
- What happens to many people behind one address? To one person with many addresses?
- Is the check-and-insert safe when two requests arrive together?
- What personal data is stored, and for how long?
- What does a refused visitor see, and does it tell them when to try again?

## How this project uses it

- **What is limited:** new scans from the public form. Resubmitting a page already waiting is free. Owner tools (the `enqueue` command) aren't limited.
- **Limits (settings):** 5 new scans per visitor per rolling hour, 200 for everyone per rolling day, and at most 20 scans waiting or running.
- **Visitor:** `apps/web/src/lib/visitor.ts`. `CLIENT_IP_SOURCE` picks the trusted header: `cloudfront` in production, `x-forwarded-for` (last entry) in development. IPv6 is grouped by /64. Unreadable addresses share one key, so they're still limited, together.
- **Privacy:** the key is an HMAC of the address with `RATE_LIMIT_SECRET`, stored in a `submissions` table not linked to any scan, and deleted after a day.
- **Exactness:** `enqueueScan` in `packages/db/src/queue.ts` takes a transaction-scoped advisory lock (`pg_advisory_xact_lock`) before counting, so simultaneous submissions take turns. A test sends 10 at once with a limit of 3 and expects exactly 3; it fails when the lock is removed.
- **Refusals** show a message saying which limit applied and, for the visitor limit, how many minutes until a slot frees up. They're logged with the reason only.
- **Off switch:** `SUBMISSIONS_ENABLED`. Production starts with it off; the form is replaced by a notice, and the server action refuses too.
- **Production must** set `CLIENT_IP_SOURCE` and a 32+ character `RATE_LIMIT_SECRET`, or the app refuses to accept submissions. And the server's security group must accept only CloudFront (M3), or the header could be faked.
- **Not done:** the refusal is a normal page with a message, not an HTTP 429. Server Actions reply through React, which has no way to set a status code. The visitor sees the same message either way.
