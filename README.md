# Accessibility Audit Dashboard

Submit a website's address, and a background worker scans it for accessibility problems with [axe-core](https://github.com/dequelabs/axe-core) in a real headless browser. Results are stored in PostgreSQL, and a dashboard shows each site's issues, grouped by how severely they affect users, and how its score changes over time.

**Status: in progress.** The app is complete and safe for the public, running locally with Docker Compose (milestones M2 and M2.5), with CI on every pull request (the first half of M4). Next: deployment to AWS (M3). See [Milestones](#milestones).

![The result page for a scan: a score of 59 out of 100 marked "Needs work", failed WCAG rules counted by impact (2 critical, 3 serious), and the first problem found: images must have alternative text, 33 elements.](docs/screenshots/result.png)

<details>
<summary>More screenshots: home page, score history, dark mode, phone</summary>

![Home page: the address form, and a list of tracked pages with their latest scores (59 "Needs work", and three at 100 "Good").](docs/screenshots/home.png)

![History page: a line chart of one page's score over two scans (59 both times), and a table of every scan with its score and counts by impact.](docs/screenshots/history.png)

![The same result page in dark mode.](docs/screenshots/result-dark.png)

![The result page on a phone-sized screen: breadcrumbs, title and the score card stacked in one column.](docs/screenshots/result-mobile.png)

</details>

## How it works

The deployment below is the plan for M3; locally, the same two containers run with Docker Compose, plus a PostgreSQL container in place of Neon.

```mermaid
flowchart LR
  visitor([Visitor's browser])
  sites([Websites being scanned])

  subgraph aws ["AWS, Stockholm (planned, M3)"]
    cf["CloudFront<br/>HTTPS"]
    subgraph ec2 ["EC2 server, Docker Compose"]
      web["web<br/>Next.js dashboard"]
      worker["worker<br/>Playwright + axe-core"]
    end
  end

  neon[("Neon PostgreSQL, Frankfurt<br/>pages, scans, issues, queue")]

  visitor -- HTTPS --> cf --> web
  web -- "save scan, read results" --> neon
  web -- "POST /wake" --> worker
  worker -- "claim scan, save results" --> neon
  worker -- "only through the SSRF guard" --> sites
```

1. A URL is submitted on the dashboard. The web app saves a **job** in the database and replies straight away (a scan can take 5–30 seconds, too long to keep a page waiting).
2. The web app tells the **worker** there is new work. The worker claims the job from the database queue, opens the page in headless Chromium with Playwright, and runs axe-core on it.
3. The worker stores the issues and a score, and marks the job done (or failed, with the reason). Only failed **WCAG** rules lower the score; axe-core's best-practice rules are shown as suggestions.
4. The dashboard shows the results and each site's history.

## Tech stack

| Part | Choice | Why |
|---|---|---|
| Language | TypeScript | One language for the web app and the worker |
| Dashboard and API | Next.js (App Router) | Pages and API routes in one app |
| Scanner | Playwright + `@axe-core/playwright` | Playwright drives a real browser; axe-core checks the loaded page against accessibility rules |
| Database | PostgreSQL on Neon | Managed, so the small server's memory goes to the browser, and data outlives the server |
| Database access | Drizzle ORM | TypeScript schema, SQL-like queries, generated migration files |
| Job queue | A PostgreSQL table (`FOR UPDATE SKIP LOCKED`) | No extra queue service to run on a small server |
| Hosting | AWS EC2 + CloudFront | One small server running Docker; CloudFront provides HTTPS |
| CI/CD | GitHub Actions | Checks on every pull request; automated deploys |
| Monitoring | CloudWatch | Logs and alarms |
| Tests | Vitest | Fast TypeScript tests |

## Folder plan

The folders fill in as the milestones are built.

| Path | What it will hold |
|---|---|
| `apps/web/src/app/` | Next.js pages: `/` (submit + showcased pages), `/privacy` (privacy notice: keep it true when anything it describes changes), `/scans/[id]` (live status and results, private behind its link), `/pages/[id]` (score history, showcased pages only); `actions.ts` (the submit form's server code) |
| `apps/web/src/components/` | `SubmitForm`, `RescanButton` ("Scan again now"), `StatusPoller` (refreshes while a scan runs), `IssueList`, `ScoreBadge` (score with its colour band), `Breadcrumbs` (back link and trail), `ScoreHistoryChart` |
| `apps/web/src/lib/` | Database connection, worker doorbell, display helpers, `visitor.ts` (which IP a request came from, hashed for the rate limits), `submissions.ts` (limit settings and on/off switch) |
| `apps/worker/` | The scanner worker: claims jobs, runs Playwright and axe-core, stores results |
| `apps/worker/src/scanner/` | `scan.ts` (runs one scan), `url-guard.ts` + `blocked-ranges.ts` (which addresses are safe), `egress-proxy.ts` (enforces it during the scan), `score.ts` (0–100 score), `types.ts` (result shape) |
| `apps/worker/src/main.ts` | The worker service: starts Chromium, listens for the doorbell, runs the queue |
| `apps/worker/src/worker/` | `queue-runner.ts` (the one-scan-at-a-time loop), `wake-server.ts` (`POST /wake`, `GET /health`), `log.ts` (one JSON line per event) |
| `apps/worker/src/cli/` | Owner commands: `scan-url.ts` (`npm run scan`: scan one URL directly), `enqueue.ts` (`npm run enqueue`: queue an owner scan) and `showcase.ts` (`npm run showcase`: choose the public pages) |
| `apps/worker/test/` | Tests, including real-browser tests against local pages in `test/fixtures/` |
| `packages/db/src/schema.ts` | The tables: `pages` → `scans` (each scan is also a queue job) → `issues`; `submissions` (hashed visitor keys for rate limits, kept one day) |
| `packages/db/src/queue.ts` | Queue and results queries: enqueue (with the submission limits), claim (`FOR UPDATE SKIP LOCKED`), complete, fail, recover stuck scans |
| `packages/db/drizzle/` | Generated SQL migrations (committed and reviewed) |
| `packages/db/test/` | Queue and limit tests against a real PostgreSQL, including simultaneous claims and submissions |
| `apps/web/test/` | Tests for reading and hashing visitor addresses and the submission settings |
| `docs/journal.md` | Dated build notes: decisions, problems and fixes |
| `docs/concepts/` | Short notes on the concepts this project relies on |
| `.github/workflows/ci.yml` | CI: type-check, lint, migrations-match-schema check and all tests (with PostgreSQL 18 and Chromium), plus a smoke test of the whole app started with Docker Compose, on every pull request and push to `main` |
| `e2e/smoke-test.ts` | Smoke test of the running app, from outside like a visitor (its own small workspace, `e2e/`) |
| `biome.jsonc` | Linter settings (Biome), with comments; deliberate exceptions are marked in the code with `biome-ignore` and a reason |
| `.github/dependabot.yml` | Weekly grouped update pull requests for npm packages, Docker base images and GitHub Actions (major Node and PostgreSQL versions excluded) |
| `docker-compose.yml` | The whole app: `db`, `migrate` (one-off job), `worker`, `web`; how they connect is explained at the top of the file |
| `apps/web/Dockerfile`, `apps/worker/Dockerfile` | How each image is built (build from the repository root); `.dockerignore` keeps secrets and local files out |
| `.env.example` | Settings the app reads; copy to `.env` |

`web` and `worker` are separate programs because a scan runs a whole browser: keeping it out of the web app means a slow or crashing scan can't take the dashboard down. They share one database package so both always agree on the tables.

## Running it locally

Needs Node.js 22 or newer and Docker (for the local PostgreSQL).

```bash
npm install                        # install everything (all apps share one install)
npx playwright install chromium    # download the browser Playwright uses (once)
cp .env.example .env               # local settings; points at the Docker database
npm run db:up                      # start PostgreSQL 18 in Docker (waits until it's ready)
npm run db:migrate                 # create or update the tables
npm test                           # run all tests (needs the database running)
npm run typecheck                  # check types without building
npm run lint                       # Biome: likely bugs and confusing patterns (CI runs it too)
```

Run the app, in two terminals:

```bash
npm run worker      # terminal 1: the worker service (Ctrl+C stops it cleanly)
npm run dev:web     # terminal 2: the dashboard at http://localhost:3000
```

**Or run the whole app in Docker**, exactly as the server will (no Node.js needed on the machine, only Docker):

```bash
# .env needs a secret for hashing visitors' IP addresses:
#   RATE_LIMIT_SECRET=<output of: openssl rand -hex 32>
#   SUBMISSIONS_ENABLED=true     (off by default, as in production)
npm run app:up      # builds the images, runs migrations, starts db, worker and web
                    # the dashboard is at http://localhost:3000
docker compose logs -f worker   # follow the worker's log
npm run smoke       # smoke test: pages load, a submission goes through, axe on every page
npm run app:down    # stop everything (the data is kept)
```

Stop `npm run dev:web` and `npm run worker` first: the container uses port 3000 too, and two workers would share one queue. The owner commands (`npm run showcase`, `npm run enqueue`) work against the containers' database as well, since it is the same one on port 5432.

The web app reads the same root `.env` through a link at `apps/web/.env` (create it once with `ln -s ../../.env apps/web/.env`). From the terminal instead of the dashboard: `npm run enqueue -- https://example.com` queues a scan and shows its progress.

Or skip the queue and scan one page directly: `npm run scan -- https://example.com` (add `--json` for the full result).

**Public and private.** Visitors' results are private: each scan is reachable only through its own unguessable link, is marked `noindex`, and appears in no list. Only pages you choose are public, on the home page with a score history built from your own (owner) scans:

```bash
npm run showcase -- add https://example.com/      # show it and queue a scan
npm run showcase -- remove https://example.com/   # hide it again (scans are kept)
npm run showcase -- list
npm run enqueue -- https://example.com/           # rescan it; adds a point to its history
npm run delete-scan -- <scan link or id>          # delete one result on request (privacy page offers this)
```

Visitors who submit a page that finished scanning in the last 10 minutes get that result instead of a new scan ("Scan again now" forces a new one). Visitors' results are deleted after 30 days (the result page shows the date); the worker checks once at start-up and then daily, and logs what it deleted (`"expired data deleted"`). Owner scans are kept.

After changing `packages/db/src/schema.ts`, run `npm run db:generate` to write a new migration file, check the SQL it produced, then `npm run db:migrate`. To wipe the local database completely: `docker compose down -v`.

### How a scan travels through the system

```mermaid
sequenceDiagram
  actor V as Visitor
  participant W as web (Next.js)
  participant D as PostgreSQL
  participant K as worker
  participant S as Scanned site

  V->>W: submit an address
  W->>D: check limits, save scan "queued"
  W->>K: POST /wake (the doorbell)
  W-->>V: result page (refreshes itself while waiting)
  K->>D: claim the oldest queued scan ("running")
  K->>S: load the page in headless Chromium, run axe-core
  K->>D: save score and issues ("done"), or the reason ("failed")
  V->>W: result page refreshes
  W->>D: read the scan
  W-->>V: score, problems and suggestions
```

The worker checks the queue at start-up, whenever it's woken (`POST /wake`), and every 5 minutes as a safety net. It runs one scan at a time. Scans left "running" by a crash go back in the queue after 5 minutes, and are marked failed after 3 attempts.

### How the scanner keeps itself safe

The scanner opens addresses that strangers submit, so it must never be tricked into reaching internal addresses such as `localhost`, private networks or the cloud metadata service (an attack called SSRF; see [docs/concepts/ssrf-and-csrf.md](docs/concepts/ssrf-and-csrf.md)). Two layers:

1. **URL guard** (`url-guard.ts`): before a scan, checks the scheme, port and host, looks up the host's IP addresses and refuses anything in a private or internal range (`blocked-ranges.ts`).
2. **Egress proxy** (`egress-proxy.ts`): during the scan, *every* connection the browser makes (redirects, images, scripts, WebSockets) goes through a small proxy that repeats the check and connects only to the IP address it checked.

It also limits how much one scan can use, so a single page can't tie up the worker's only browser:

- **Time:** 30 seconds to load the page, and 60 seconds for the whole scan, including running axe. A page that freezes the browser after loading is stopped too.
- **Size:** the egress proxy stops a page that downloads more than 25 MB or opens more than 300 connections. The connection limit also stops anyone using the scanner to flood another website.
- **Results:** at most 5 example elements per issue, each shortened to 300 characters.

### Common problems

- **"Executable doesn't exist" when scanning or testing:** the browser isn't downloaded. Run `npx playwright install chromium`. The Playwright version is pinned (`1.65.2`) because each version expects one specific browser build.
- **"DNS lookup failed" for a real website:** the machine can't look up public addresses itself, for example inside a locked-down network where all traffic must go through a proxy. The scanner normally connects directly, so it can check each address. For development on such a machine only, set `SCAN_UPSTREAM_PROXY` (and `SCAN_TRUSTED_PROXY_CA` if the proxy re-signs HTTPS); see `.env.example`. Both are refused in production.
- **A scan fails with "answered with an error (HTTP 4xx/5xx)":** the site returned an error page instead of the real page (not found, server error, or a proxy refusing it). Error pages are never scored.
- **Tests fail with "Can't reach the test PostgreSQL":** the database isn't running. Run `npm run db:up`.
- **"DATABASE_URL is not set":** copy `.env.example` to `.env`.
- **The dashboard shows an error about `DATABASE_URL`:** `apps/web/.env` is missing; create the link shown above.
- **A scan stays "queued":** the worker isn't running (`npm run worker`), or it's busy with an earlier scan. Its log shows which.
- **The dashboard shows "Cannot read properties of undefined" after a schema change:** the development server keeps one database connection across reloads, and it still has the old schema. Restart `npm run dev:web` after `npm run db:migrate`.
- **"You can start 5 new scans per hour" while developing:** the limits apply locally too. Raise `SCAN_LIMIT_PER_VISITOR_PER_HOUR` in `.env` and restart the web app, or clear the counts: `docker compose exec db psql -U a11y a11y_audit -c "delete from submissions"`.
- **The form says scanning is switched off:** `SUBMISSIONS_ENABLED` is `false` (or, in production, not set to `true`).
- **A scan fails with "took longer than 60 seconds" or "too big to scan":** the page hit one of the limits above. The limits are in `scan.ts` (`DEFAULTS`) and `egress-proxy.ts` (`DEFAULT_EGRESS_LIMITS`).
- **`npm run app:up` fails with "Set RATE_LIMIT_SECRET in .env":** add it (see "Run the whole app in Docker" above).
- **The `migrate` container exits with "permission denied":** a file on your machine was readable only by you. The worker image now makes its files readable whatever their permissions on disk; rebuild with `npm run app:up`.
- **"port is already allocated" for 3000:** `npm run dev:web` is still running. Stop it, or stop the containers with `npm run app:down`.
- **A scan is "Refused":** the URL guard or the egress proxy blocked it; the message says why. Ports other than 80/443, `localhost` and private addresses are refused on purpose.

## Milestones

- [x] **M0.** Project setup: repo, README, build journal, concept notes
- [ ] **M1.** AWS account safety: budget alerts, MFA, a non-root admin user
- [x] **M2.** App working locally
  - [x] **M2a.** Scanner core: Playwright + axe-core, score, SSRF protection, tests
  - [x] **M2b.** Database (PostgreSQL + Drizzle), job queue and worker service
  - [x] **M2c.** Dashboard (checked with axe in light and dark mode, by keyboard, and at 320px)
  - [x] The whole app in Docker Compose (`npm run app:up`)
- [x] **M2.5.** Public-ready, built locally
  - [x] Rate limits, daily and queue caps, submissions on/off switch
  - [x] Scan time and size limits
  - [x] Private result links, showcase list, 10-minute shared results
  - [x] 30-day deletion of visitors' scans
- [ ] **M3.** First deployment, open to the public: EC2 (or another free provider), security group, CloudFront HTTPS, server-side SSRF protections
- [ ] **M4.** CI/CD
  - [x] CI: type-check, lint, tests, and a smoke test of the whole app (with axe on every page, light and dark) on every pull request; `main` protected
  - [x] Dependabot: weekly grouped updates and security alerts
  - [ ] CD: images to a registry, migrations, automated deploy, rollback
- [ ] **M5.** Monitoring: CloudWatch logs and alarms
- [ ] **M6.** Case study, screenshots and demo video
  - [x] Architecture diagrams and screenshots in this README
- [ ] **M7.** Terraform for the infrastructure (stretch)

## Docs

- [Build journal](docs/journal.md)
- Concepts:
  - [Caching](docs/concepts/caching.md)
  - [Certificates, HTTPS and proxies](docs/concepts/certificates-and-proxies.md)
  - [ORMs, query builders and migrations](docs/concepts/orms-and-migrations.md)
  - [Database schema](docs/concepts/database-schema.md)
  - [Job queues, locking and ACID](docs/concepts/job-queues.md)
  - [SSRF and CSRF](docs/concepts/ssrf-and-csrf.md)
  - [Rate limiting and client IP addresses](docs/concepts/rate-limiting-and-client-ips.md)
  - [IAM](docs/concepts/iam.md)
  - [Amazon EC2](docs/concepts/ec2.md)
  - [Terraform, and how it differs from Docker Compose](docs/concepts/terraform-and-docker-compose.md)
  - [The AWS Free plan and its limits](docs/concepts/aws-free-plan.md)
