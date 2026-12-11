# The web app image (Next.js dashboard).
#
# Build from the REPOSITORY ROOT:
#   docker build -f apps/web/Dockerfile -t a11y-audit-web .
# Normally docker compose builds it for you (docker-compose.yml).
#
# Two stages: "build" has every tool needed to compile the app; the final
# stage copies in only the compiled result. Build tools and source never
# reach the image that runs, which keeps it small and with less to attack.

# ---------- Stage 1: build ----------
FROM node:24-bookworm-slim AS build
WORKDIR /app

# Dependencies first (cached until these files change; see the worker's Dockerfile).
COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/
COPY apps/worker/package.json apps/worker/
COPY packages/db/package.json packages/db/
RUN npm ci -w @a11y-audit/web -w @a11y-audit/db --include-workspace-root

COPY tsconfig.base.json ./
COPY packages/db packages/db
COPY apps/web apps/web

# next.config.ts sets output: "standalone": the build writes a self-contained
# server (server.js plus only the node_modules files it really uses) to
# apps/web/.next/standalone.
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build -w @a11y-audit/web

# ---------- Stage 2: run ----------
FROM node:24-bookworm-slim
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
# Listen on every interface inside the container, so Docker can forward
# traffic to it (the default would be the container's own localhost only).
ENV HOSTNAME=0.0.0.0
ENV PORT=3000

# The standalone server keeps the monorepo's folder layout, so the app's
# server.js ends up in apps/web/. Static files (CSS, browser JavaScript) are
# not included in standalone and are copied next to it.
COPY --from=build --chown=node:node /app/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /app/apps/web/.next/static ./apps/web/.next/static

# Not root (see the worker's Dockerfile).
USER node
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
