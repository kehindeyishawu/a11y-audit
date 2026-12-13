# CI and CD

**Core idea:** a robot checks every change on a fresh machine, so mistakes are caught in minutes by the pipeline, not by visitors. CI (continuous integration) answers "is this change safe to merge?" by installing, type-checking, testing and building. CD (continuous delivery or deployment) takes a merged change to the server: build images, push them to a registry, apply migrations, restart. CI needs only the code; CD also needs access to the server and its secrets.

**Trade-off:** each push waits a few minutes for a result, and the pipeline file is one more thing to maintain. In exchange, `main` stays working, and "works on my machine" problems show up early, because the robot's machine is fresh every time.

## Vocabulary (GitHub Actions)

- **Workflow:** a YAML file in `.github/workflows/`; like a package.json script that GitHub runs for you.
- **Trigger (`on:`):** what starts it: a push, a pull request, a schedule, a button.
- **Job:** one machine's worth of work. Jobs run in parallel on separate machines unless one `needs` another.
- **Step:** one command (`run:`) or a ready-made action (`uses:`) inside a job.
- **Runner:** the throwaway machine (here Ubuntu) that runs a job, deleted afterwards.
- **Service container:** a helper container for a job, such as a database for the tests.
- **Cache:** downloads (npm packages) kept between runs to save time.
- **Secrets:** encrypted values (passwords, keys) a workflow can use without them appearing in the code or logs. Needed for CD, not for CI.
- **Branch protection:** a repository rule that blocks merging into `main` unless the checks pass.

## Common patterns

- Run CI on every pull request and on pushes to the main branch.
- `npm ci`, never `npm install`, so the lockfile is followed exactly.
- Cancel older runs when a newer commit arrives (`concurrency`).
- Give the workflow's token only the permissions it needs (`permissions: contents: read`).
- Put a time limit on each job.
- CD runs only after CI passes, and only from the main branch.

## Questions to ask

- Does it run the same checks a developer runs locally?
- Does it use the same versions as production (Node, PostgreSQL)?
- What happens on failure: who sees it, and what is blocked?
- What can the workflow access, and is that the minimum?
- What does it cost (free minutes for private repositories)?

## How this project uses it

`.github/workflows/ci.yml` runs on every pull request and every push to `main`. Two jobs in parallel:

- **Types and tests:** a PostgreSQL 18 service container (the same major version as Neon and local), Node 24 (as in the images), `npm ci`, Playwright's headless Chromium, `npm run typecheck`, a check that the migrations match `schema.ts` (`drizzle-kit generate` must produce nothing new), then all tests.
- **Docker smoke test:** builds both images, starts the whole app with Docker Compose, waits for the health checks, then checks it from outside like a visitor (pages, a submission through the worker, privacy headers, axe on every page).

Branch protection is the missing piece: GitHub offers it free only for public repositories, and this one stays private while it's being built, so it is switched on when the repository goes public. The CD half (images pushed to a registry, migrations, deploy to EC2, rollback) comes with M3's server.
