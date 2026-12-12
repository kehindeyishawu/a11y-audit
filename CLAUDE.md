# CLAUDE.md: accessibility-audit dashboard (flagship)

Project-specific instructions. When Claude Code is started from the workspace folder one level up, that folder's `CLAUDE.md` adds the workspace-wide rules too.

> This file is committed with the project, so it must stay free of personal details about Kehinde and of anything that could harm the project (secrets, keys, credentials, internal addresses). Those belong only in the root `CLAUDE.md`, which is never in Git.

## Accessibility-audit dashboard (`a11y-audit/`, flagship)

A user submits a URL, a worker scans it with axe-core in a headless browser, results are stored in PostgreSQL, and a dashboard shows each site's issues and score history. It runs on a real, deployed cloud setup.

**Decided 2026-12-09:**
- **Database: Neon** (managed serverless PostgreSQL, free tier) instead of PostgreSQL in a container. Keeps memory free on the small server for the headless browser, and the data survives if the AWS server or account goes away. Put Neon in the AWS region nearest the server (see Region below). Neon's free tier sleeps when idle and has a compute-hour budget, so the worker must not poll the database constantly (the web app notifies the worker; a slow fallback check only). Verify current free limits and that no card is needed before relying on them.
- **Local development uses PostgreSQL 18 in Docker** (a `db` service in `docker-compose.yml`); Neon is used only for the deployed app. Keep the local major version the same as the Neon project's (both PostgreSQL 18). The app uses Neon's direct address (no `-pooler`) with `sslmode=verify-full`. The app talks to both through a standard PostgreSQL driver (`pg` with Drizzle's `node-postgres` adapter), switched only by `DATABASE_URL`.
- **Stack:** TypeScript throughout; Next.js (App Router) for the dashboard and API; a Node.js worker using Playwright with `@axe-core/playwright`; **Drizzle** for database access, with generated migration files that are reviewed in pull requests and applied by the pipeline; Vitest for tests; Docker Compose locally.
- **Region (revised 2026-12-12): AWS in `eu-north-1` (Stockholm), Neon in `aws-eu-central-1` (Frankfurt).** Frankfurt for both was the plan, but on AWS's Free plan the region is fixed by the account's single project, which was created in Stockholm, and Neon has no Stockholm region. Frankfurt is Neon's nearest, adding roughly 20-30 ms per database query.
- **Job queue in PostgreSQL** (a `jobs` table claimed with `FOR UPDATE SKIP LOCKED`), no Redis.
- **HTTPS: CloudFront in front of EC2 is the leading option** (free `*.cloudfront.net` address with AWS's certificate; lock the server's security group to CloudFront's managed prefix list). Confirm current free terms at the first-deployment step before committing.
- **Repo is public (since 2026-12-12).** `main` is protected by a ruleset: changes arrive through pull requests, and both CI jobs (`Types and tests`, `Docker images build`) must pass, on a branch up to date with `main`, before merging. No direct or force pushes to `main`. Work on a branch, open a pull request, and leave the merge to the repository owner.
- **Project docs from day one:** `docs/journal.md` (dated decisions, problems and fixes) and `docs/concepts/` (short notes on concepts the project uses).
- **Public submissions (wanted):** anyone may try the scanner. The app is not deployed until it is safe for the public: the protections are built and tested locally first (M2.5). They are: SSRF blocking (refuse private/internal addresses, including after redirects; IMDSv2; minimal instance permissions), per-visitor rate limits plus a global daily cap and queue cap, scan time and size limits, visitors' results private behind unguessable links and deleted after about 30 days unless the site is showcased (results live only in the database; no copy in the visitor's browser), and a public dashboard that shows only sites the owner chooses to showcase. No login or user accounts: visitors submit anonymously, and owner tasks (choosing showcased sites) are commands, not web pages. A `SUBMISSIONS_ENABLED` setting switches submissions off without a redeploy; deployments start with it off, are checked, then it is switched on.

## Milestones
Keep each one working before starting the next. Each ends with an update to `docs/journal.md`.

- **M0. Setup:** repo, README skeleton, folder plan, `docs/journal.md`, first `docs/concepts/` notes.
- **M1. AWS account safety (before anything else on AWS):** check the account's free-plan credits and end date; budget and billing alarm; MFA on the root user; a separate admin user for daily work; AWS CLI set up.
- **M2. App working locally:**
  - **M2a. Scanner core:** a function that takes a URL, runs axe in Playwright and returns structured results; tests; SSRF protection.
  - **M2b. Queue, database and worker:** Drizzle schema and migrations on the local Docker PostgreSQL; submit a URL, a job is queued, the worker claims and scans it, results are stored.
  - **M2c. Dashboard:** site list, issues grouped by impact, score history. The dashboard itself must be fully accessible.
  - Ends with `docker compose up` running the whole app locally.
- **M2.5. Public-ready (local):** the app-level protections under "Public submissions" (rate limits, daily and queue caps, scan time and size limits, private result links, 30-day deletion of visitors' scans, showcase list, the `SUBMISSIONS_ENABLED` switch), with tests, all on the development machine.
- **M3. First deployment, open to the public:** on AWS (or another free provider if the AWS account is unavailable). Docker on a single small EC2 server (consider Lightsail only if the free credits clearly cover it, since it is a paid service), database on Neon, firewall via security group, HTTPS via CloudFront (see above), protected instance metadata (IMDSv2). **No domain purchase.** Verify current free terms before choosing, and record the options and trade-offs in `docs/journal.md`. Server-side protections here too: IMDSv2, minimal instance permissions, network-level egress blocking of private ranges. Deploy with submissions off, verify, then switch them on. Keep the privacy page (`/privacy`) true: CloudFront access logs stay off, and the hosting it names (AWS Stockholm, Neon Frankfurt, CloudFront) matches the deployment; update the page in the same change if anything differs.
- **M4. CI/CD (both halves):** GitHub Actions running lint, type-check and tests on every pull request, with branch protection so failing changes can't merge; Docker images built and pushed to a registry; database migrations applied by the pipeline; automated deploy to EC2 using stored secrets; a rollback path.
- **M5. Monitoring:** CloudWatch logs and alarms (CPU, disk, site down) with email notifications.
- **M6. Case study and portfolio entry:** architecture diagram, real screenshots, short demo video, the Info page in the agreed section order. This project sets the template for later case studies: write down the conventions (badge names, status labels, section headings, alt-text style) in the portfolio repo.
- **M7. Stretch (optional):** **Terraform** for the AWS setup, with every resource and setting commented, then possibly managed pieces (ECS, RDS).

Free-tier safety: the AWS free period is limited and the account can be suspended after it ends, so make the deployment easy to recreate, and keep screenshots, an architecture diagram and a short demo video on the case study so the project still proves itself if the live link goes down. Keep the scope small; a finished small version beats an unfinished big one.
