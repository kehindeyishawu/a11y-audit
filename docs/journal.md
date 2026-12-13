# Build journal

Dated notes written while building: what was decided and why, what went wrong and how it was fixed, and what I'd change. Newest entries at the bottom. These notes feed the case study's "Challenges" and "What I'd do differently" sections, so they record what actually happened, not a tidied-up version.

---

## 2026-12-09: Planning and project setup (M0)

### What the project is
A dashboard where you submit a website's address, a worker scans it with axe-core in a headless browser, and the results (issues grouped by severity, a score, history over time) are stored and shown. Deployed on AWS with CI/CD and monitoring.

### Decisions

**Database on Neon instead of PostgreSQL in a container on the server.**
- The plan targets one small free-tier server (about 1 GB of RAM). A headless browser needs most of that, and PostgreSQL would compete for it.
- With a managed database, the scan history survives if the server is rebuilt or the cloud account changes.
- Trade-offs accepted: every query crosses the network (so Neon goes in the same AWS region as the server), the app depends on a second outside service, and I don't practise running PostgreSQL myself in this project.
- Neon's free tier sleeps when idle and has a monthly compute budget. A worker checking the database every few seconds would keep it awake all the time, so the design is: the web app notifies the worker when a job is added, and the worker only does a slow fallback check otherwise.

**Job queue in PostgreSQL, no Redis.**
- Scans take seconds and run a full browser, so they can't run inside a web request. They go into a `jobs` table, and the worker claims them one at a time.
- `SELECT … FOR UPDATE SKIP LOCKED` lets a worker lock one queued row and skip rows another worker already holds, so no job is ever processed twice.
- Considered Redis (or a dedicated queue service): rejected for now. It would be one more service using memory on a small server, for a job rate that PostgreSQL handles easily.

**Drizzle for database access.**
- Compared Prisma, Drizzle, Kysely and Sequelize (see [concepts/orms-and-migrations.md](concepts/orms-and-migrations.md)).
- Chose Drizzle: the schema is TypeScript and is the single source of truth, migration files are generated from schema changes and reviewed in pull requests, and queries stay close to SQL. The queue's locking query needs raw SQL, which Drizzle handles naturally.
- Kysely was the closest alternative (even closer to SQL), but migrations are written by hand. Generated, reviewed migrations match how teams usually work.

**HTTPS through CloudFront in front of the server (leading option, to confirm at M3).**
- No domain will be bought, so the options were a free dynamic-DNS subdomain with a Let's Encrypt certificate (managed by Caddy on the server), or CloudFront's free `*.cloudfront.net` address with AWS's own certificate.
- CloudFront: no certificate to manage or renew on the server, and it can cache public pages. The connection from CloudFront to the server is plain HTTP, so the server's security group will only accept traffic from CloudFront's published address list.
- Downside: the address is random-looking. To revisit at M3, after checking current free-tier terms.

**Public submissions, but not at first.**
- Letting anyone try the scanner is the point of a demo, but a server that opens any URL it's given is a classic security risk (SSRF: requests to internal addresses such as the cloud metadata service). Open forms also attract bots, which could exhaust free-tier limits.
- So the scanner stays admin-only until a dedicated milestone (M3.5) adds address blocking, rate limits, scan limits, private result links and a curated public showcase.

**Separate web app and worker, one shared database package.**
- A scan runs a whole browser; keeping it in its own process means a slow or crashing scan can't take the dashboard down.
- Both use `packages/db` so they always agree on the tables.

### Done
- Repository created (private while building), README with planned architecture, folder plan and milestones, `.gitignore` that keeps `.env` files and Terraform state out of Git.
- First concept notes: caching, certificates and proxies, ORMs and migrations, job queues.

### Next
M1: AWS account safety, before anything is created on AWS.

---

## 2026-12-09: Region and AWS account (M1 starts)

**Region: `eu-central-1` (Frankfurt), for both AWS and Neon.**
- The server and the database must be in the same region, or every query crosses a long distance.
- Frankfurt has every service the project needs, Neon offers it, and it's reasonably close to both West Africa and the rest of Europe. Ireland (`eu-west-1`) was the equal alternative.

**AWS account on the Free plan.**
- The Free plan can't be charged, lasts 6 months or until the credits are used, and closes the account when it ends (see [concepts/aws-free-plan.md](concepts/aws-free-plan.md)). The project is set up so that code (GitHub) and data (Neon) don't depend on the account surviving.

---

## 2026-12-10: Scanner core (M2a)

### Built
- `scanUrl()`: opens a page in a fresh headless Chromium context, runs axe-core, and returns a compact result: issues grouped by impact, a few example elements per issue, counts, and a score.
- **Score:** 100 minus a penalty per *failed rule* (critical 10, serious 7, moderate 3, minor 1), never below 0. Counting rules rather than elements was deliberate: 40 images without alt text are one problem to fix, and counting elements would push nearly every real site to 0. The score is labelled as this project's own rule of thumb for tracking change over time, not an official measure.
- **URL guard:** only http/https, only ports 80/443, no usernames or passwords in URLs, no `localhost`/`.local`/`.internal` names, and every resolved IP address checked against private, loopback, link-local (metadata), carrier-grade NAT, documentation, multicast and reserved ranges, for IPv4 and IPv6, including IPv4 addresses hidden inside IPv6 (`::ffff:127.0.0.1`, `::ffff:a9fe:a9fe`) and NAT64.
- 57 tests, including real-browser tests against local pages.

### Challenge: the first version could be redirected to the metadata service
- **First design:** check the submitted URL, then check every request the browser makes using Playwright's `route()` interception.
- **What the test showed:** a page answering `302 → http://169.254.169.254/latest/meta-data/` got through. `route()` saw the first request but **not the redirect**: redirects are followed inside the browser's network stack. The request only failed in testing because there was no metadata service on the test machine. On an EC2 server it would have reached it, and the instance's temporary credentials could have leaked.
- **Fix: an egress proxy.** Every connection the scan browser makes now goes through a small proxy inside the worker. For each connection it resolves the host itself, checks every IP address, and connects to the exact IP it checked. This also closes DNS rebinding (a name that resolves to a public address for the check and an internal one a moment later), which the first design had listed as a known gap.
- **Second issue found by the same test:** after the fix, the blocked redirect no longer reached the metadata service, but the browser displayed the proxy's "403 Forbidden" page and the scanner scanned *that*. The proxy now remembers the hosts it refused, and a scan that ends on one is reported as blocked.
- **Checking the tests themselves:** a test proving the browser can't reach `localhost` around the proxy passed even when the explicit proxy setting was removed. A probe showed why: Playwright already sends loopback traffic through context proxies by default, and without any proxy the same page *does* reach localhost. So the test does detect a bypass. The setting stays explicit so safety doesn't rest on a library default.

### What I'd do differently
- Test the attack (the redirect) before writing the defence. The first design looked complete on paper, and only the failing test showed it wasn't.

### Notes
- Playwright is pinned to `1.65.2` because each version expects one specific Chromium build.
- The scanner connects directly to websites so it can check each address. It won't work inside networks that only allow traffic through an outside proxy.

### Next
M2b: Drizzle schema on Neon, the job queue and the worker loop.

---

## 2026-12-10: Local database in Docker, Neon only for the live app

- **Decision:** develop against PostgreSQL 17 running in Docker on the development machine; use Neon only once the app is deployed.
- **Why:** no account or internet needed to develop, data can be wiped and recreated in seconds, tests run against a real PostgreSQL, and development never uses Neon's free compute hours.
- **Keeping the two the same:** same PostgreSQL major version as the Neon project; one standard driver (`pg`) for both, so the only difference is the `DATABASE_URL` setting; the same Drizzle migrations create the tables in both.

---

## 2026-12-10: Database, queue and worker service (M2b)

### Built
- **Schema** (`packages/db/src/schema.ts`): `pages` (one per normalised URL, so repeat scans form a history) → `scans` (each is also a queue job) → `issues`. Status and impact are PostgreSQL enums, so invalid values can't be stored. Issue examples are a JSON column because they're only ever shown with their issue.
- **First migration** generated by drizzle-kit and committed (`packages/db/drizzle/0000_initial_schema.sql`).
- **Queue functions:** enqueue (with duplicate protection), claim (`FOR UPDATE SKIP LOCKED`), complete, fail, recover stuck scans.
- **Worker service** (`apps/worker/src/main.ts`): one Chromium reused across scans (restarted if it crashes), a `/wake` doorbell and `/health` check on an internal port, a 5-minute safety-net timer, JSON log lines, and a clean shutdown that finishes the current scan before exiting.
- Tests run against a real PostgreSQL in a throwaway database per test suite. 76 tests in total.

### Decisions
- **The scan row is the job.** A separate `jobs` table would duplicate status and timestamps and need keeping in step with `scans`.
- **The claim query is raw SQL,** not the query builder: it's the heart of the queue, and it's easiest to review when it reads exactly as PostgreSQL runs it.
- **Results are only saved if the scan is still "running".** If recovery has already handed the scan to another attempt, a slow first attempt can't overwrite it.
- **Users see failure reasons only for expected failures** (refused URL, site down). Unexpected errors are logged in full but shown as a generic message, so internal details never reach the page.

### Challenge: a test that couldn't fail
- The worker has a subtle gap: it asks the queue "anything left?", gets "no", and in that instant a new scan arrives and the doorbell rings. The ring sees the worker still busy and only leaves a note; if the loop ignored the note, the new scan would wait for the 5-minute safety net.
- My first test for this passed **even with the fix removed**: the new scan arrived mid-scan, and the ordinary loop picked it up anyway, so the test never reached the gap.
- Fix: the runner takes an optional `claim` function, and the test uses one that adds a scan and rings the doorbell at exactly the moment the queue reports empty. Without the fix it fails; with it, it passes.
- Second time this happened (see M2a). Lesson: **after writing a test for a fix, remove the fix and check the test fails.**

### Also checked by hand
- Ran the real worker and queued two scans: a public site (failed here only because the development sandbox can't look up public addresses) and the metadata address (refused). Both went queued → running → failed with readable reasons.
- Stopping the worker with SIGTERM (what Docker sends) logged "shutting down" and "stopped" and exited cleanly. The first attempt sent the signal to the wrong process, a reminder to check the worker's own logs rather than assume.

### Next
M2c: the dashboard. Before it, the development sandbox needs a way to scan real websites, since it can't resolve public addresses itself.

---

## 2026-12-10: Scanning real sites from the development sandbox

### Problem
The development sandbox has no DNS and no direct internet access: every connection must go through its proxy, which asks for approval per domain and decrypts/re-encrypts HTTPS with its own certificate authority. The scanner connects directly by design (so it can check each IP address), so every real scan failed with "DNS lookup failed".

### Fix (development only)
- `SCAN_UPSTREAM_PROXY`: the egress proxy still applies every check that needs no DNS (scheme, port, credentials, local host names, typed-in IP addresses), then hands the connection to the sandbox proxy, which resolves the name.
- `SCAN_TRUSTED_PROXY_CA`: Chromium trusts that proxy's certificate authority by its public-key hash (`--ignore-certificate-errors-spki-list`), not by switching off certificate checks.
- Both throw at start-up if `NODE_ENV=production`, so production always uses the full checks. They're set in the sandbox's own environment, not the project's `.env`.
- **Trade-off, stated plainly:** in this mode a host name that resolves to a private address can't be caught by our code. Acceptable for development scans that only I submit; never for the public app.

### Bug found: error pages were being scored
- The first "successful" real scan had no page title. Looking at the page text showed the scanner had scored the proxy's **"Approval required" page (HTTP 403)**, not the site.
- The same would happen in production with any 404 or 500 page. Now a scan fails with "The website answered with an error (HTTP 403) instead of the page" when the main page's status is 400 or above. The test for it fails when the check is removed.

### First real scan
The live portfolio site: 100/100, 41 rules passed, 1 needing manual review.

---

## 2026-12-10: Dashboard (M2c), and M2 complete

### Built
- **Home:** submit form and the list of scanned pages with their last score.
- **Scan page:** live status (refreshes every 2 seconds while queued or running, announced to screen readers), then score, failed rules by impact, and the issues grouped by impact with example elements and fix links.
- **History page:** score over time as a line chart, plus a table of every scan.
- The form is a Server Action, so it works even before the page's JavaScript loads. "example.com" without `https://` is accepted.

### Accessibility of the dashboard itself
- Skip link, landmarks, one `h1` per page, headings in order (impact groups are `h3`, issues `h4`), labelled field with hint and error tied to it (`aria-describedby`, `aria-invalid`, `role="alert"`), visible focus ring, reduced-motion support, light and dark colour schemes.
- Impact colours are status colours shown only as a marker beside the word, never alone. The chart line colour was checked with a palette validator for both schemes. The chart has a text summary for screen readers, and the full data is in the table.
- Checked: axe (WCAG 2.2 AA + best practices) on every page in light and dark mode, no violations; keyboard path (skip link → form field); no sideways scrolling at 320 and 390 px.

### Problems and fixes
- **False contrast failure on a real site.** The portfolio's red "Get in touch" button scored as failing contrast in some scans and not others. The measured colours (#f5cfd3 on #e26e79) were the button **mid fade-in**. The scanner now waits up to 3 s for animations with an end to finish before running axe (endless ones are skipped). Confirmed on the real page (23 running animations at load, 0 contrast failures after waiting) and with a test page whose test fails without the wait. The first history point (93) is that false result; it's kept in the local data as a record.
- **Next.js couldn't resolve `./client.js` imports** in the shared database package (its bundler doesn't map `.js` to `.ts` like Node's TypeScript tools do). All relative imports now name the real `.ts` file, with TypeScript's `rewriteRelativeImportExtensions`, one rule for the whole repo.
- **The bundler tried to package the migrations folder** because `migrate.ts` refers to it with `new URL(..., import.meta.url)`. Migrations moved to their own entry point, `@a11y-audit/db/migrate`, which the web app never imports.
- **Chart text was unreadable on phones**: the SVG was drawn 640 units wide and shrunk, so 12px labels became about 5px. It now draws at its real on-screen width. The tooltip also spilled out of the card near the edges, and the axis showed "10 Dec" twice for same-day history; both fixed after looking at screenshots.

### Not done yet (by plan)
- No login: submissions must be admin-only before the app is deployed (M3).

### Next
M3: first deployment. The cloud provider depends on the AWS account review.

---

## 2026-12-10: No login; deploy only once public-ready

- **Question:** does the app need a login screen? Submissions were going to be admin-only between the first deployment and opening to the public.
- **Decision:** no login at all. The app stays on the development machine until the public protections are built and tested (new milestone **M2.5**), then the first deployment (**M3**) is also the public launch. Owner tasks such as choosing showcased sites are commands, not web pages.
- **Why:** a login (sessions, password hashing, CSRF defences) is a lot of code that exists only to protect a short admin-only phase, and every piece of it is something to secure. Public visitors were always going to submit anonymously, with rate limits and caps. Without accounts there's also no session cookie, so CSRF largely stops applying.
- **Safeguard:** a `SUBMISSIONS_ENABLED` switch. Deployments start with submissions off; once the server checks out (HTTPS, database, worker, logs), switch them on. They can be switched off again without a redeploy if anything misbehaves.
- **Trade-off:** the live link comes a little later, since the protections come first.

---

## 2026-12-10: Best-practice rules become suggestions

- **What showed the problem:** the W3C's "Before and After" demo (a site built with planted accessibility mistakes, plus a fixed copy) scored 53 before and 94 after. GOV.UK scored 97. All the points lost by the fixed demo and by GOV.UK came from two rules, `region` ("all content inside landmarks") and `landmark-one-main`. They aren't WCAG requirements but axe-core's own best-practice advice, so pages that meet WCAG looked broken.
- **Decision:** only rules tagged with a WCAG criterion lower the score. Best-practice rules are still found and shown, in a separate "Suggestions" section, because they're worth fixing.
- **How:** the scanner labels each failed rule `wcag` or `best-practice` from axe's tags (`classifyRule` in `score.ts`: any `wcag…` tag means WCAG). New `kind` column on `issues`.
- **Migration with existing data:** drizzle-kit's generated SQL added a NOT NULL column with no value, which fails on a table that already has rows. Extended it by hand: add with a temporary default, classify existing rows from their stored tags, drop the default, then recalculate old scores the new way, so the history chart doesn't show a jump that is only a rule change. Results after migrating: W3C before 59, W3C after 100, GOV.UK 100; the portfolio's false 93 stays 93 (it was a real WCAG contrast rule).
- **Hit along the way:** the dev server returned errors after the migration. Its single database connection, kept across hot reloads, still had the old schema; a restart fixed it (added to the README's common problems).
- **Tests:** score ignores suggestions (fails if the filter is removed; checked), tag classification, and a real-browser test page that meets WCAG but has no landmarks: score 100, two suggestions. axe on the updated results page: no violations in light or dark mode.
- **Follow-up, same day:** considered letting suggestions lower the score after all (an "A" vs "A+" idea: best practice as going the extra mile). Kept the number WCAG-only so the history chart stays readable (a drop always means a WCAG problem) and avoided letter grades, which would be confused with WCAG's own conformance levels A, AA and AAA. Instead, the score card shows a separate mark: "Best practices: all followed" or "Best practices: N suggestions", and the history table has a Suggestions column. Its test caught a bug: in the count subquery Drizzle printed `scans.id` as a bare `id`, which PostgreSQL read as `issues.id`, so the count was always 0; the subquery now spells out table names.

---

## 2026-12-10: M2.5 part 1, rate limits and the off switch

- **Limits:** 5 new scans per visitor per rolling hour, 200 per rolling day for everyone, at most 20 waiting or running. All settings. Resubmitting a page that's already waiting doesn't count (it creates no work); owner commands aren't limited.
- **Identifying a visitor without accounts:** by IP address. Found in Next.js's server code that it sets `X-Forwarded-For` from the connection only when the request doesn't already have one, so without a proxy a visitor can fake it. The app therefore reads only the header named by `CLIENT_IP_SOURCE`: `cloudfront` (`CloudFront-Viewer-Address`, written by CloudFront itself) in production, the last `X-Forwarded-For` entry in development. Production refuses to start submissions without this set deliberately. In M3 the security group must accept only CloudFront, or the header could still be faked by connecting directly.
- **Fairness:** IPv6 grouped by /64 (one household can have billions of addresses). Shared addresses (mobile networks, offices) are why the per-visitor limit is generous and the global caps exist.
- **Privacy:** only an HMAC of the address (keyed with `RATE_LIMIT_SECRET`) is stored, in a `submissions` table not linked to any scan, deleted after a day. Logs record only the reason a submission was refused.
- **Exact under load:** counting then inserting has a gap where simultaneous submissions all see "under the limit". `enqueueScan` takes a PostgreSQL advisory lock for the transaction so they take turns. Test: 10 at once with a limit of 3 lets exactly 3 through; with the lock removed it failed 3 runs out of 3.
- **Off switch:** `SUBMISSIONS_ENABLED`, off by default in production. The form is replaced by a notice and the server action refuses as well (anyone can post to it directly).
- **Checked in the browser** with a temporary limit of 2: two accepted, the third refused with "try again in 60 minutes", announced by the existing alert. Found that the refusal also marked the address field invalid, so a screen reader would say the address was wrong; now only real address errors do. Off switch checked the same way.
- **Not done:** refusals aren't sent as HTTP 429, because Server Actions reply through React and can't set a status. The visitor sees the same message.
- **Next in M2.5:** scan time and size limits, private result links, 30-day deletion, showcase list.

---

## 2026-12-10: M2.5 part 2, scan time and size limits

- **Time:** loading already had a 30-second timeout, but nothing limited the rest of the scan. A test page that loads normally and then locks up its JavaScript in an endless loop held the scan **for ever** (the test only ended at its own 30-second timeout). With one shared browser, one such page would stop all scanning. Now the whole scan has 60 seconds; at the deadline its browser context is closed, which stops whatever step is running, and the scan fails with "took longer than 60 seconds". That stays well under the worker's 5-minute stuck-scan recovery, so a slow scan is never mistaken for a crashed worker.
- **Size:** the egress proxy already sees every byte, so it counts them. Past 25 MB downloaded or 300 connections it cuts every connection and refuses new ones. If that happens while the page is loading, the scan fails ("too big to scan"): a page with parts missing would get a misleading score. After loading, it just stops further downloads (e.g. a video).
- **Why count connections, not requests:** inside an HTTPS tunnel the proxy only sees encrypted bytes, so it can't count requests. A browser opens one tunnel per site (or a few), and many requests travel through each.
- **The connection limit also protects other people:** without it, a submitted page could make our server send thousands of requests to some third-party site.
- **Tests:** proxy passes a 2 MB download under a 3 MB limit and cuts it under a 1 MB limit; refuses a third connection with a limit of 2; real-browser tests for the frozen page and a page with a 3 MB image. Each scanner test fails with its fix removed (checked).
- **Real sites still fine:** GOV.UK and the portfolio rescanned normally, 100 each.

---

## 2026-12-11: M2.5 part 3, private results, showcase and shared results; navigation and score colours

- **Privacy problem found while planning:** the home page listed every page anyone had scanned, and each page's history listed every scan with its time. Once public, a visitor could see what strangers scanned (an internal test site, a client's unreleased page) and how often a company checks its site.
- **Decision:** visitors' results are private. A scan is reachable only by its own link (a random UUID), the page is `noindex` (meta tag and `X-Robots-Tag`), and `Referrer-Policy: no-referrer` stops the link leaking to sites the page links to. Only pages the owner showcases (`npm run showcase -- add <url>`) are listed and have a history, and that history contains **owner scans only** (new `scans.source`: `visitor` or `owner`). A page that isn't showcased answers "not found" at its history address, just like a page that doesn't exist.
- **Shared results:** a visitor gets an existing scan of the same URL if one is waiting, running, or finished in the last 10 minutes; it costs nothing and doesn't count against their limit. The result page shows its age, with "Scan again now" for a fresh one. Sharing a result is private because scans store nothing about who asked. Owner scans are never taken from a visitor's, so the public history stays the owner's own.
- **Migration, again by hand:** `scans.source` is NOT NULL, and drizzle-kit gave existing rows no value. Existing scans became `owner` (the app wasn't public when they were made), then the default was dropped so code must always say who asked.
- **Navigation:** every page now has a breadcrumb (`nav aria-label="Breadcrumb"`, list, `aria-current="page"`) and a back link to the **parent page**, not the browser's previous page: someone arriving from a shared link has no previous page here. The breadcrumb separator is drawn by CSS with empty alternative text, since CSS-drawn text can otherwise be read aloud.
- **Score colours:** three bands (90+ Good, 50-89 Needs work, under 50 Poor) as soft tints with darker text of the same hue and the band's name, so colour is never the only signal. Text contrast checked: at least 5.7:1 in light mode and 8:1 in dark mode.
- **Checked:** two visitor journeys in the browser (a recent showcased result is shared instantly; a private page gets its own scan with no history link, and its history address is "not found"); "Scan again now" made a fresh scan that stayed out of the public history; axe on every page type in light and dark mode, no violations; keyboard order. Found and fixed: the new back link made the page scroll sideways at 320 px (a long URL can't wrap without `overflow-wrap: anywhere`).
- **Copy kept honest:** the home page first said showcased pages are "scanned regularly", but nothing schedules rescans yet. Now: "rescanned from time to time". Scheduled rescans could come later.

---

## 2026-12-11: M2.5 part 4, deleting visitors' results after 30 days

- **What is deleted** (`deleteExpiredData`, run by the worker at start-up and then daily): visitors' finished or failed scans older than 30 days, with their issues; pages left with no scans that aren't showcased (even a bare URL says what someone scanned); rate-limit hashes older than a day. That last one was only tidied when someone submitted, so on a quiet day hashes would have outlived their one-day promise.
- **What is kept:** owner scans (the public history), and anything still waiting or running.
- **Visitors are told:** a visitor's result page says "This result will be deleted on <date>".
- **Daily, not more often:** plenty for a 30-day rule, and the database is touched as rarely as possible.
- **Tests:** old visitor result deleted with its issues and empty page; recent visitor results, owner scans and in-progress scans kept; a page with other scans and a showcased page kept; old hashes deleted.
- **Checked a guess and corrected it:** I wrote the subquery with full table names expecting the same Drizzle trap as before. Putting `${pages.id}` back still passed: in a DELETE, Drizzle writes `"pages"."id"` in full. The comment now says that, and that spelling names out is just the safe habit.
- **Noted for M3:** the worker's 5-minute safety-net check queries the database every 5 minutes. Neon's free tier suspends after about 5 minutes idle, so this would keep it awake around the clock and use up compute hours. In production the safety net should run much less often (e.g. every 30-60 minutes); the doorbell handles normal work.
- **M2.5 complete.** Everything listed under "Public submissions" is built and tested locally.

---

## 2026-12-11: AWS account restored; M1 resumes

- The account (on hold since sign-up over an address check) is active on the **Free plan**: $100 in credits, up to $100 more for completing activities, no charges within the Free Tier terms. The plan ends on **11 June 2027** or when the credits run out, whichever comes first. This matches [concepts/aws-free-plan.md](concepts/aws-free-plan.md).
- AWS set up an empty console project during onboarding. It is left unused: resources are created one by one, deliberately, so every part of the setup is understood (and later describable in Terraform), and wizards tend to add costly extras such as NAT gateways or load balancers.
- The phone number isn't verified yet. M1 doesn't need it (MFA will use an authenticator app, not SMS); to be checked before M3 in case AWS requires it to launch servers.
- **M3 stays on AWS** now that the account is back.

---

## 2026-12-12: Region changes to Stockholm; AWS on hold again

- **What happened:** on the new AWS console, the region belongs to the *project*, and the account's only project was created in Stockholm (`eu-north-1`). The Free plan allows **one project**. Closing it to start a new one in Frankfurt doesn't free the slot: a closed project can be reopened for 90 days and still counts during that time. So no new project, and for now no usable one. Next step: reopen it (if the console offers that) or ask AWS support to reverse the closure.
- **Decision:** stay in Stockholm. The server goes to `eu-north-1`; the database goes to Neon's nearest region, Frankfurt (`aws-eu-central-1`), since Neon has no Stockholm region and can't move a database between regions later.
- **Cost of the decision:** each query crosses Stockholm–Frankfurt, roughly 20-30 ms. A dashboard page makes 2-4 queries, so about 0.1 s slower per page. Acceptable; noted for the case study as a real constraint, not a design choice.
- **Lesson:** on a new account, read how the console scopes things (projects, regions, limits) before creating or closing anything; a "delete" can be a 90-day soft delete that blocks what comes next.

---

## 2026-12-12: The whole app in Docker Compose (end of M2)

- **Images:** `web` is built in two stages: one compiles Next.js, and the final image gets only the self-contained server (`output: "standalone"`), about 400 MB. `worker` is Node plus Playwright's Chromium *headless shell* and its system libraries, about 1.3 GB, almost all of it the browser and fonts. Both run as the unprivileged `node` user, not root.
- **Compose:** `db`, then a one-off `migrate` job (same image as the worker), then `worker` and `web`, which start only after migrations succeed. Only the web app is published, on 127.0.0.1; the worker has no published port (checked: unreachable from the host). Memory ceilings (worker 1 GB, web 512 MB) mean a runaway page kills only its container, which restarts.
- **Problems hit:**
  - Playwright installs browsers in the installing user's home. The install ran as root but the worker runs as `node`, so it wouldn't have found Chromium. Fixed with a shared `PLAYWRIGHT_BROWSERS_PATH=/ms-playwright`.
  - The `migrate` job failed with "permission denied" on `drizzle/meta/_journal.json`: on this machine the file was readable only by its owner, Docker copied that as it was, and the `node` user couldn't read it. The image now makes its files world-readable after copying. (Git stores only normal permissions, so a fresh clone wouldn't hit this, but local builds would.)
  - `tsx` moved from devDependencies to dependencies: the containers run the TypeScript with it.
- **Checked in the containers:** a real scan through the form (W3C "news", 66, 1.9 s) with the full production checks (no development proxy); the metadata address `169.254.169.254` refused; `docker compose stop` gave a clean shutdown ("shutting down" then "stopped").
- **Memory, measured:** web 75 MB, worker 237 MB idle with Chromium running and about 255 MB during a scan, local database 88 MB (Neon in production). About 350-400 MB for the app: a 1 GB server works, 2 GB is comfortable. Input for choosing the instance in M3.
- **M2 is now complete**, including its last item.

---

## 2026-12-12: Privacy page

- **Why:** the visitor key is a keyed hash of the IP address. Because the site holds the key, GDPR still counts it as personal data (pseudonymised, not anonymous), which is allowed but must be explained to visitors before the app is public.
- **What `/privacy` says:** who runs the site and how to make contact (a link to the portfolio's contact section, so no email address is published in this repository); what is stored for a scan (the address and results, nothing about the visitor), that results are private behind their link, shared for 10 minutes with anyone submitting the same address, and deleted after 30 days; how the IP address is used (rate limits only), turned into a keyed hash, stored apart from scans and deleted after a day; the legal basis (legitimate interest, Article 6(1)(f)); no cookies, browser storage, analytics or third-party scripts; the hosting (AWS Stockholm, Neon Frankfurt, CloudFront with access logs off); visitors' rights, including asking for a scan to be deleted early.
- **Kept honest:** each statement on the page is commented with the code it depends on. Checked: no `Set-Cookie` on any page and no browser storage in the code. The hosting statements describe the M3 deployment, so CLAUDE.md's M3 notes now say to keep CloudFront access logs off and update the page if the setup differs.
- **Promise made keepable:** the page offers to delete a result on request, so there is now an owner command for it, `npm run delete-scan -- <link or id>`, with tests.
- Linked from every page's footer and next to the form. axe: no violations in light or dark mode.

---

## 2026-12-12: Neon project created; the development sandbox can't reach it (corrected below: it can)

- **Neon:** project created in Frankfurt (`aws-eu-central-1`). The default database is `neondb` (only the connection string names it, so no change needed). The newer Connect dialog has no pooling switch: it gives the **pooled** address, and the **direct** one is the same host without `-pooler`. Neon's agent setup (an account-wide tool login) was skipped: the app needs one connection string, not access to the whole account.
- **Problem:** this development machine runs in a sandbox whose network goes through a web proxy. The proxy carries HTTP and HTTPS only. PostgreSQL uses its own protocol on port 5432, so after the host was allowed, the TCP connection opened but the proxy dropped the PostgreSQL handshake ("server closed the connection unexpectedly"; with PostgreSQL 17's direct TLS negotiation, "SSL SYSCALL error: EOF"). Tested from Node and from `psql` in a container: same result.
- **Decision:** don't work around it (Neon's HTTP driver would mean a second database driver just for development). Migrations reach Neon from places with normal networking: the server's `migrate` container in M3, and the pipeline in M4. The connection string stays in the local `.env` as `NEON_DATABASE_URL`, never in git or chat.
- **Noted for M3:** `pg` warns that `sslmode=require` will mean weaker checking in its next major version; use `sslmode=verify-full` in the production string to keep full certificate checks.

---

## 2026-12-12: Neon connected after all; PostgreSQL 18 everywhere

- **Correction to the entry above:** the sandbox *can* reach Neon. Allowing the host for HTTPS (443) wasn't enough; allowing it for TCP port 5432 too was. Lesson: firewall rules are per host **and port**, and a database isn't web traffic.
- **Direct, not pooled:** the app uses Neon's direct address (no `-pooler`). The pooler (PgBouncer) exists for serverless apps that open hundreds of short connections; ours are two long-running services with about 10-15 connections in total, and the pooler's one-transaction-per-connection mode would rule out some PostgreSQL features. Switching later is a one-word change in the connection string.
- **`sslmode=verify-full`** in the string: encrypt *and* check that the certificate belongs to this Neon host. Neon's default `require` is treated as strict by today's `pg`, but will mean "encrypt without checking who" in its next major version.
- **Version surprise:** the Neon project runs PostgreSQL **18.7**; the local database was 17. Neon's default had changed, and the version is easy to miss when creating a project. Rather than recreate the Neon project on the older version, local moved to `postgres:18-alpine` (the local database was wiped and recreated; 17's data files don't open in 18; the image also now keeps data under `/var/lib/postgresql`). All 138 tests pass on 18.
- **Checked against Neon:** the 4 migrations applied (tables `issues`, `pages`, `scans`, `submissions`); then the Docker app pointed at Neon ran a real scan through the form (W3C "news", 66, stored and shown). The test scan was then deleted from Neon with `npm run delete-scan`. First connection after Neon's compute slept: about 1-3 s; after that, normal.

---

## 2026-12-12: CI (first half of M4)

- **What:** `.github/workflows/ci.yml`, on every pull request and push to `main`. Job 1: PostgreSQL 18 service container, Node 24, `npm ci`, headless Chromium, type-check, a migrations-match-schema check, all tests. Job 2: both Docker images build. Least-privilege token (`contents: read`), time limits, older runs cancelled when a newer commit arrives.
- **Migrations check:** `drizzle-kit generate` in CI must produce no new file. If `schema.ts` changed without a generated migration, CI fails, instead of the deployed database quietly missing the change.
- **Not done, and why:** branch protection (blocking merges when CI fails) is free on GitHub only for public repositories; this one is private while being built, so it is switched on when it goes public. Lint: the repository has no linter yet; it is the next small addition, then a CI step.

---

## 2026-12-12: Repository public; `main` protected

- **Before going public:** scanned all commits (including deleted files) for secrets and private details. None found: no `.env`, keys, connection strings or screenshots were ever committed. The only AWS account number in the docs is AWS's documentation placeholder.
- **Commit authors fixed:** commits made from the development sandbox carried a placeholder address, so GitHub showed them unlinked to any account. The history was rewritten once (before publishing, while no one else had a copy) to use the owner's GitHub noreply address, which links the commits without exposing a personal email. Checked that every branch's files were identical before and after, then force-pushed with `--force-with-lease`.
- **Branch protection:** free on GitHub only for public repositories (the API refused it while private: "Upgrade to GitHub Pro or make this repository public"). Now a ruleset on `main`: pull request required (0 approvals: one maintainer can't approve their own), both CI jobs must pass on a branch up to date with `main`, no deletions, no force pushes, no bypass list. Why it matters: CI alone only reports, after the code is already on `main`; once `main` deploys automatically (M4), only a gate stops a broken change reaching the live site.

---

## 2026-12-12: Dependabot; notes on kinds of tests

- **Dependabot:** `.github/dependabot.yml` asks for weekly update pull requests for npm packages, the Dockerfiles' base images, the Compose file's images and GitHub Actions. Small (minor and patch) npm updates are grouped into one pull request; major ones come separately, since they can break things. Major versions of Node (stay on the 24 LTS line) and PostgreSQL (must match Neon's 18) are excluded: those moves are made deliberately. Security alerts and security-fix pull requests are separate switches in the repository settings. Every Dependabot pull request goes through CI like any other change.
- **Concept note:** `docs/concepts/testing-levels.md`: unit, integration, smoke and end-to-end tests, health checks (shallow vs deep, liveness vs readiness), other kinds of tests, and what this project does with each. Noted there: our health checks are shallow on purpose, because a deep check every 30 s would keep Neon's free compute from ever sleeping; and the next testing additions (an automated smoke test before deploying, automated accessibility checks of the dashboard in CI).

---

## 2026-12-12: Dependabot's first round

- **Actions `v5` → `v7`** (checkout, setup-node): fine, merged.
- **`@types/node` 24 → 26: reverted.** CI passed, but the types must match the Node version that actually runs the code (24): with Node 26's types, TypeScript would accept functions that only exist on 26 and crash on 24, and no test would notice until someone used one. `.github/dependabot.yml` now skips major versions of `@types/node` (it already skipped Node's for the Docker images). Lesson: green CI means "nothing we test broke", not "this update is right"; major version bumps deserve a look at what they change.
- **Security alert, esbuild (medium):** a hole in esbuild's development server (`esbuild serve`, which this project never runs), in a development-only package. Dependabot couldn't fix it because the old esbuild 0.18 came from inside `drizzle-kit`, through an outdated helper (`@esbuild-kit/core-utils`). Fixed with an npm `overrides` entry in the root `package.json` that gives that helper esbuild 0.25 (the patched line, which drizzle-kit itself already uses). Checked: `npm audit` 0 vulnerabilities; `drizzle-kit generate` and `check` still work; all tests pass. Remove the override once drizzle-kit drops the old helper.

---

## 2026-12-12: Linter (Biome); CI half of M4 complete

- **Choice:** Biome rather than ESLint. ESLint's TypeScript plugin supports TypeScript up to 6.0 and this project is on 7; Next.js 16 no longer ships its own `next lint`. Biome needs no TypeScript integration, has React and Next.js rule sets, and is the alternative `create-next-app` itself offers. Linting only; formatting stays off (it would rewrite every file at once).
- **First run: 26 findings.** Real ones fixed: an assignment hidden in a `while` condition in the queue runner; untyped `let`s; `!` assertions in the history page and chart, restructured so TypeScript proves the values exist (`flatMap`, an early return) instead of being told to trust us. Deliberate ones kept with a `biome-ignore` comment and the reason (reduced-motion `!important`; the breadcrumb separator's fallback line; index keys on a fixed list). Excluded: test fixture pages (inaccessible on purpose) and `!` in tests.
- **Checked:** the linter fails on a planted mistake (exit code 1) and passes clean; the changed chart still draws correctly with one scan and with two (labels, line, crosshair, tooltip), axe finds no violations; all tests pass.
- **CI now runs:** type-check, lint, migrations-match-schema, all tests, both Docker builds, on every pull request, with `main` protected. That completes the CI half of M4; the CD half (images to a registry, migrations, deploy, rollback, smoke test) needs the server.

---

## 2026-12-12: Smoke test in CI

- **Why:** the two container bugs found when the images were first built (Chromium installed where the app user couldn't find it; a migration file it couldn't read) both let the images *build* and only failed on *start*. A build check can't catch that; starting the app can. And an accessibility scanner's own pages were only checked with axe by hand.
- **What:** `e2e/smoke-test.ts` (its own small workspace, so its tools are declared and type-checked). CI job "Docker smoke test" replaces "Docker images build": `docker compose up --build --wait` (builds the images, so that check is kept), then a headless browser on the runner, outside the containers, loads the pages, submits a scan, checks privacy headers and runs axe on each page. On failure the job prints the containers' logs.
- **No internet needed:** the test submits the cloud metadata address, which the scanner refuses by design; the result page shows "Failed" within a second. That still covers form, rate limit, queue, worker, SSRF guard and result page. The history chart gets data from a seeded showcased page with two finished scans, created through the app's own functions as "running" so the live worker never picks them up.
- **Problems hit:** axe needs a page opened from a browser context (`browser.newContext()`), not `browser.newPage()`; and a crashed first run left extra seed scans, so the chart check failed on the second run. The seed now clears its own page's scans first, so the test can run any number of times.
- **Checked:** passes twice in a row; fails (exit 1) when the worker is stopped.
- **Added after review:** every page is checked in light *and* dark mode, and a finished result page (seeded with one problem and one suggestion) is checked too: it is the busiest page and the most likely to change. Proved the dark-mode run really uses dark colours: with the dark secondary text colour made too faint on purpose, all five dark checks failed and the light ones passed.
- **Ruleset:** the required check "Docker images build" no longer exists, so the branch rule must require "Docker smoke test" instead.

---

## 2026-12-13: README diagrams and screenshots (M6 groundwork)

- **Diagrams in Mermaid** (text that GitHub draws as a diagram, so it's edited like code and reviewed in pull requests): a system overview (visitor, CloudFront, the EC2 server's two containers, Neon, the scanned sites), labelled as the M3 plan; and a sequence diagram of one scan from submission to result. They replace hand-drawn text diagrams.
- **Screenshots** (`docs/screenshots/`): home, a finished result, the history chart, dark mode and a phone-sized view, taken from the app running in Docker Compose with real scans. Each has alt text describing what it shows, not just "screenshot". The README status line was out of date (it still said M2.5 was next) and now matches the milestones.
- **Noticed while taking them:** on a phone, the breadcrumbs wrap so each "/" starts a line; readable and passes axe, but clumsy. A small UX fix for later.
