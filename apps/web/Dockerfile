# Nevarro web — static Vite build served by Caddy (gzip + SPA fallback).
# Build context must be the repo root:
#   docker build -f apps/web/Dockerfile \
#     --build-arg VITE_API_URL=https://api.nevarroapp.com \
#     --build-arg VITE_SEARCH_URL=https://search.nevarroapp.com .
#
# VITE_API_URL is baked in at build time (Vite inlines import.meta.env).
# On Railway, set it as a service variable — it is passed to matching ARGs.

FROM node:20-slim AS build

RUN corepack enable
WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY apps/mobile/package.json apps/mobile/
COPY apps/extension/package.json apps/extension/
COPY packages/api-client/package.json packages/api-client/
COPY packages/email/package.json packages/email/
COPY packages/hooks/package.json packages/hooks/
COPY packages/ui/package.json packages/ui/

RUN pnpm install --frozen-lockfile --filter @nevarro/web...

COPY packages packages
COPY apps/web apps/web

ARG VITE_API_URL
ENV VITE_API_URL=$VITE_API_URL
# Base URL of the Python search service (the "Add new" tab calls it directly).
ARG VITE_SEARCH_URL
ENV VITE_SEARCH_URL=$VITE_SEARCH_URL

# Optional product analytics. Unset = no analytics script at all.
ARG VITE_POSTHOG_KEY
ENV VITE_POSTHOG_KEY=$VITE_POSTHOG_KEY
ARG VITE_POSTHOG_HOST
ENV VITE_POSTHOG_HOST=$VITE_POSTHOG_HOST

RUN pnpm --filter @nevarro/web build

FROM caddy:2-alpine

COPY apps/web/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/apps/web/dist /srv

# Caddy binds :{$PORT:8080}. Railway normally injects PORT, but with no EXPOSE
# there is nothing for its target-port detection to fall back on if it does not.
EXPOSE 8080
