# Nevarro API — Fastify server.
# Build context must be the repo root (the image needs the pnpm workspace):
#   docker build -f apps/api/Dockerfile .
#
# The app runs from TypeScript source via tsx: the workspace packages
# (@nevarro/email) export .ts entry points, so a plain `node dist` build can't
# resolve them. tsx is a production dependency; this mirrors how dev and the
# worker already run. A compiled build is a tracked follow-up.

FROM node:20-slim

# Prisma engines need openssl on slim images.
RUN apt-get update -y \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

RUN corepack enable
WORKDIR /app

# Manifests first so dependency install caches across source-only changes.
# pnpm's frozen lockfile needs every workspace project's package.json present.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY apps/mobile/package.json apps/mobile/
COPY apps/extension/package.json apps/extension/
COPY packages/api-client/package.json packages/api-client/
COPY packages/email/package.json packages/email/
COPY packages/hooks/package.json packages/hooks/
COPY packages/ui/package.json packages/ui/

# Prisma schema before install: @nevarro/api's postinstall runs `prisma generate`.
COPY apps/api/prisma apps/api/prisma

RUN pnpm install --frozen-lockfile --filter @nevarro/api...

COPY apps/api apps/api
COPY packages packages

# The catalogue data three `apps/api/scripts` read at `../../../services/search/data`.
#
# Without it `backfill-source-paid.ts`, `backfill-capability`'s upstream and
# `assign-rungs.ts` all die on ENOENT the moment they are run in production —
# which is where they are meant to be run. The paid backfill is the only thing
# that marks an existing source row as charging money, so until it can run, a
# reader can tap Subscribe on one of the nine paid publications and the worker
# runs the solver against a paywall. Data only, no code; the search service
# builds from its own context and is unaffected.
COPY services/search/data services/search/data

ENV NODE_ENV=production
# Cap the old-space heap so a leak crashes fast and Railway restarts a clean
# process, instead of the container degrading for hours and then getting OOM
# killed with nothing useful in the logs. An env var rather than a baked CLI
# flag so the ceiling can be retuned from the dashboard without a rebuild —
# raise it with the container's memory limit, never above it.
ENV NODE_OPTIONS="--max-old-space-size=512"
EXPOSE 3000

# Liveness probe — hits /ready on the bound port (Railway injects PORT). Uses
# node (always present) rather than curl/wget, which the slim base lacks.
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "require('http').get('http://127.0.0.1:'+(process.env.PORT||3000)+'/ready',r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))"

# Apply migrations, then serve. Railway injects PORT; config.ts reads it.
# Migrate, then `exec` the runtime **directly** so it becomes PID 1 and receives
# SIGTERM. Neither `sh -c "a && b"` nor `pnpm run` forwards signals to the node
# process underneath them, so the graceful shutdown in src/index.ts never ran on
# a Railway redeploy — every deploy hard-killed in-flight requests and open
# Postgres/Redis connections. Verified by sending SIGTERM to the built image and
# watching for the "shutdown signal received" line.
WORKDIR /app/apps/api
CMD ["sh", "-c", "pnpm exec prisma migrate deploy && exec node_modules/.bin/tsx src/index.ts"]
