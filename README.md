# Accessibility Audit Dashboard

Submit a website's address, and a background worker scans it for accessibility problems with [axe-core](https://github.com/dequelabs/axe-core) in a real headless browser. Results are stored in PostgreSQL, and a dashboard shows each site's issues, grouped by how severely they affect users, and how its score changes over time.

**Status: in progress.** Milestone M0 (project setup) is done; the app itself is next. See [Milestones](#milestones).

## How it will work

```
                    ┌──────────────────────── AWS ────────────────────────┐
 Browser ──HTTPS──▶ │ CloudFront ──▶ EC2 server (Docker)                  │
                    │                 ├─ web     Next.js dashboard + API  │
                    │                 └─ worker  Playwright + axe-core ───┼──▶ websites being scanned
                    └───────────────────────┬─────────────────────────────┘
                                            │
                                 Neon (managed PostgreSQL)
                                 sites, scans, issues, job queue
```

1. A URL is submitted on the dashboard. The web app saves a **job** in the database and replies straight away (a scan can take 5–30 seconds, too long to keep a page waiting).
2. The web app tells the **worker** there is new work. The worker claims the job from the database queue, opens the page in headless Chromium with Playwright, and runs axe-core on it.
3. The worker stores the issues and a score, and marks the job done (or failed, with the reason).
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
| `apps/web/` | Next.js dashboard and API |
| `apps/worker/` | The scanner worker: claims jobs, runs Playwright and axe-core, stores results |
| `packages/db/` | Drizzle schema, migrations and queue queries, shared by `web` and `worker` |
| `docs/journal.md` | Dated build notes: decisions, problems and fixes |
| `docs/concepts/` | Short notes on the concepts this project relies on |
| `docker-compose.yml` | Runs the whole app locally |

`web` and `worker` are separate programs because a scan runs a whole browser: keeping it out of the web app means a slow or crashing scan can't take the dashboard down. They share one database package so both always agree on the tables.

## Running it locally

Coming in milestone M2.

## Milestones

- [x] **M0.** Project setup: repo, README, build journal, concept notes
- [ ] **M1.** AWS account safety: budget alerts, MFA, a non-root admin user
- [ ] **M2.** App working locally: scanner core, queue and worker, dashboard
- [ ] **M3.** First deployment on AWS: EC2, security group, CloudFront HTTPS
- [ ] **M3.5.** Open to the public: SSRF protection, rate limits, private result links
- [ ] **M4.** CI/CD: pull-request checks, image builds, automated deploys, rollback
- [ ] **M5.** Monitoring: CloudWatch logs and alarms
- [ ] **M6.** Case study, screenshots and demo video
- [ ] **M7.** Terraform for the infrastructure (stretch)

## Docs

- [Build journal](docs/journal.md)
- Concepts:
  - [Caching](docs/concepts/caching.md)
  - [Certificates, HTTPS and proxies](docs/concepts/certificates-and-proxies.md)
  - [ORMs, query builders and migrations](docs/concepts/orms-and-migrations.md)
  - [Job queues](docs/concepts/job-queues.md)
  - [SSRF and CSRF](docs/concepts/ssrf-and-csrf.md)
  - [IAM](docs/concepts/iam.md)
  - [Amazon EC2](docs/concepts/ec2.md)
  - [Terraform, and how it differs from Docker Compose](docs/concepts/terraform-and-docker-compose.md)
  - [The AWS Free plan and its limits](docs/concepts/aws-free-plan.md)
