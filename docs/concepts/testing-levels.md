# Kinds of tests, health checks and smoke tests

**Core idea:** different tests answer different questions. Small, fast tests check one piece in detail; slower, broader tests check that the pieces work together and that the assembled app starts. The further from a single function, the more realistic the test, but also slower and more fragile, so projects have many small tests and few big ones (the "test pyramid").

| Kind | Question | Speed |
|---|---|---|
| Unit | Does this one function do the right thing? | milliseconds |
| Integration | Do these pieces work together (code + real database, code + real browser)? | seconds |
| Smoke | Does the assembled app start and respond at all? | about a minute |
| End-to-end | Does a real user journey work from start to finish? | minutes |

## Smoke tests

Named after electronics: switch the board on; if it smokes, nothing else is worth testing. For an app: start it, wait until it reports healthy, request a page or two, check for `200 OK`. It doesn't check that results are *correct*, only that the app *runs*. It catches what a build can't: an image can build fine and fail on start (a file the app user can't read, a browser installed where the app can't find it).

## Health checks

Two halves:

1. **The program offers a cheap way to ask "are you OK?"**, usually a small endpoint that answers fast.
2. **Something outside asks regularly and acts on the answer:** Docker marks a container healthy or unhealthy; other services wait for "healthy" before starting; in production a load balancer stops sending traffic to an unhealthy server, an orchestrator restarts it, a monitor sends an alert.

Choices:

- **Shallow vs deep.** Shallow: "my process responds". Deep: "...and my database answers too". Deep finds more problems, but costs a database query on every check.
- **Liveness vs readiness.** Liveness: "am I stuck? restart me". Readiness: "can I take work right now? if not, send it elsewhere for now".

## Other kinds worth knowing

- **Regression test:** reproduces a fixed bug, so it stays fixed.
- **Accessibility test:** automated checks (axe) of the UI for screen-reader, keyboard and contrast problems.
- **Dependency scanning:** checks the packages used against a database of known vulnerabilities (Dependabot, `npm audit`).
- **Load/performance test:** behaviour under many simultaneous users (k6, autocannon).
- **Mutation testing:** deliberately breaks the code to check that some test fails; tests the tests (Stryker automates it).
- **Property-based/fuzz test:** many generated or random inputs, looking for crashes.
- **Snapshot / visual regression:** compares output or screenshots with a saved copy.
- **Contract test:** two services agree on the data format they exchange.
- **Synthetic monitoring:** a robot uses the *live* site on a schedule; a smoke test that never stops.
- **Acceptance test:** the person who asked for a feature confirms it does what they wanted.

## How this project uses them

- **Unit and integration:** 138 Vitest tests, run in CI: scoring and URL-guard units; the queue, limits and deletion against a real PostgreSQL; the scanner against a real headless Chromium on local test pages.
- **Regression tests:** written for bugs found along the way (e.g. Drizzle printing a bare `id` in a subquery, which made a count always 0).
- **Mutation testing, by hand:** key protections were removed on purpose to confirm a test fails without them (the advisory lock in the concurrency test, the scan time limit, the WCAG-only score filter).
- **Health checks:** the worker's `GET /health` returns `ok` (`apps/worker/src/worker/wake-server.ts`); the web app's check requests its home page; the database uses `pg_isready`. All in `docker-compose.yml`, which uses them to start services in order (`depends_on: condition: service_healthy`) and in `npm run app:up` (`--wait`). The checks are **shallow on purpose**: a check every 30 s that queried Neon would keep its free compute from ever sleeping. In Docker Compose, "unhealthy" is only a label; nothing restarts the container, so on the server an alarm (M5) has to notice.
- **Dependency scanning:** Dependabot alerts and security updates, plus weekly grouped version updates (`.github/dependabot.yml`). Major versions of Node and PostgreSQL are excluded: they're moved deliberately, PostgreSQL together with Neon.
- **Smoke test, automated** (`e2e/smoke-test.ts`, CI job "Docker smoke test"): `docker compose up --build --wait` builds and starts everything and waits for the health checks; then a headless browser on the runner, outside the containers, submits a scan through the form, waits for the worker's result and checks the privacy headers; then it loads the home, privacy and history pages, a finished result page (seeded with an example problem and suggestion, so its lists have content) and the failed result, and runs **axe on every page in light and in dark mode** (each mode has its own colours): the scanner's own pages must pass. The submitted address is the cloud metadata address, which the scanner refuses by design, so no website is contacted and the test can't be flaky because of one; it still exercises form, rate limit, queue, worker, SSRF guard and result page. A showcased page with two scans is seeded through the app's own queue functions. Checked: it fails when the worker is stopped.
- **End-to-end with a real scan:** still by hand (it needs a real website to scan).
