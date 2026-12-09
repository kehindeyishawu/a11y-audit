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
