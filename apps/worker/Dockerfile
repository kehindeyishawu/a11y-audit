# The worker image: Node.js, the scanner code and a headless Chromium.
#
# Build from the REPOSITORY ROOT (the monorepo's lockfile and the shared
# database package live there):
#   docker build -f apps/worker/Dockerfile -t a11y-audit-worker .
# Normally docker compose builds it for you (docker-compose.yml).
#
# The same image also runs database migrations (the "migrate" service in
# docker-compose.yml), because it already contains the database package.

# Node 24 is the current long-term-support release. "slim" is Debian with
# little else installed, so the image stays small; Chromium's system
# libraries are added below.
FROM node:24-bookworm-slim

WORKDIR /app

# 1. Dependencies first, in their own layer: Docker reuses this layer on later
#    builds as long as these files are unchanged, so editing code doesn't
#    reinstall everything. Every workspace's package.json is copied because
#    `npm ci` checks them against the lockfile.
COPY package.json package-lock.json ./
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/
COPY packages/db/package.json packages/db/

# Install only what the worker needs at run time (no test tools, no web app):
#   --omit=dev         skip devDependencies (vitest, typescript...)
#   -w ...             only these workspaces (and the root's settings)
RUN npm ci --omit=dev -w @a11y-audit/worker -w @a11y-audit/db --include-workspace-root

# 2. The browser. --only-shell installs Chromium's "headless shell": the
#    smallest build, with no window support, which is all a scanner needs.
#    --with-deps also installs the system libraries it needs (fonts, etc.)
#    through apt. The version matches the playwright package exactly.
#    PLAYWRIGHT_BROWSERS_PATH: install it in a shared folder, not in root's
#    home, because the worker runs as the "node" user (below) and must find it.
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
RUN npx playwright install --with-deps --only-shell chromium \
  && rm -rf /var/lib/apt/lists/*

# 3. The code (TypeScript, run directly by tsx; there is no compile step).
COPY packages/db packages/db
COPY apps/worker/src apps/worker/src
# tsx reads the TypeScript settings (types aren't checked at run time).
COPY tsconfig.base.json ./
COPY apps/worker/tsconfig.json apps/worker/

# Make the code readable by every user, whatever the permissions were on the
# machine that built the image (a file readable only by its owner there
# would be unreadable to the "node" user here: it happened with a migration
# file). Read-only: nothing here needs write access.
RUN chmod -R a+rX /app/apps /app/packages

ENV NODE_ENV=production
# Don't run as root inside the container: if a scanned page ever broke out of
# Chromium, it would land as this unprivileged user. The "node" user comes
# with the official Node image.
USER node

# The doorbell port (POST /wake, GET /health). Only reachable on Docker's
# private network; docker-compose.yml does not publish it.
EXPOSE 4000

CMD ["node_modules/.bin/tsx", "apps/worker/src/main.ts"]
