# Deploying Nevarro (Railway)

Four services built from this repo's Dockerfiles, one from a public image, plus
managed Postgres and Redis. Deploys are triggered by pushes to `main` and gated
on the CI workflow passing — that is the pipeline: **push → CI green → Railway
builds & deploys**.

| Service     | Dockerfile / image           | Port | Context           | Notes                                                                         |
| ----------- | ---------------------------- | ---- | ----------------- | ----------------------------------------------------------------------------- |
| `api`       | `apps/api/Dockerfile`        | auto | repo root         | Runs `prisma migrate deploy` on boot                                          |
| `worker`    | `apps/api/Dockerfile.worker` | none | repo root         | BullMQ processors + Playwright Chromium                                       |
| `web`       | `apps/web/Dockerfile`        | auto | repo root         | Static SPA via Caddy                                                          |
| `search`    | `services/search/Dockerfile` | auto | `services/search` | Python/FastAPI newsletter discovery                                           |
| `typesense` | image `typesense/typesense`  | 8108 | —                 | Search index — **private, volume-backed**. See [`TYPESENSE.md`](TYPESENSE.md) |

The api/worker/web images build from the **repo root** context (they need the
pnpm workspace). The **`search`** image builds from the **`services/search`**
directory (it's a self-contained Python service — set its Railway Root Directory
to `services/search`).

## One-time setup

1. **Create the project** — railway.com → New Project → add the **Postgres**
   and **Redis** plugins. Their connection strings become `DATABASE_URL` /
   `REDIS_URL` references.
2. **Create the four services**, each connected to this GitHub repo:
   - **Root Directory**: `/` for api/worker/web; **`services/search`** for search.
   - **Config as code** — point each service's config file at the committed
     `railway.json`, so the Dockerfile path, healthcheck and restart policy come
     from a reviewed file rather than dashboard state:

     | Service  | Config file                    |
     | -------- | ------------------------------ |
     | `api`    | `apps/api/railway.json`        |
     | `worker` | `apps/api/railway.worker.json` |
     | `web`    | `apps/web/railway.json`        |
     | `search` | `railway.json` (its root dir)  |
     | `crawl`  | `railway.crawl.json` (cron)    |

     `typesense` runs from a public image, so it has no config file — its
     settings are dashboard-only. See [`TYPESENSE.md`](TYPESENSE.md).

   - Settings → **Wait for CI**: enable "check suites" so a deploy only starts
     after the GitHub CI workflow passes on the commit.
   - **Healthcheck Path**: **`/ready`** on api, `/health` on search.
     Not `/health` on api. `/health` is liveness and answers 200
     unconditionally — it does not touch the database, deliberately, so a
     Postgres blip cannot restart-loop the container. Pointing the platform at
     it is how an API with a dead database stayed in rotation serving 500s.
     `/ready` runs `SELECT 1` and returns 503 when the database is gone.
     The search service has no `/ready`, so `/health` is correct there.

3. **Domains** — Settings → Networking. DNS is on **Cloudflare** (nameservers
   `marissa`/`salvador.ns.cloudflare.com`); GoDaddy is the registrar only. Add
   the CNAMEs Railway shows you there:

   | Name                    | Service | Cloudflare proxy |
   | ----------------------- | ------- | ---------------- |
   | `nevarroapp.com`        | web     | Proxied          |
   | `api.nevarroapp.com`    | api     | **DNS-only**     |
   | `search.nevarroapp.com` | search  | **DNS-only**     |

   The **apex serves the app** — not `app.nevarroapp.com`. One origin, so
   there is no cookie/SEO split between a marketing host and an app host.
   `www` is a 301 redirect rule to the apex. `COOKIE_DOMAIN=nevarroapp.com`
   covers the apex and both subdomains.

   Each record must be **DNS-only (grey cloud) while Railway issues the
   certificate** — an ACME challenge through Cloudflare's proxy fails. Turn the
   proxy on for the apex afterwards, and set SSL/TLS to **Full (strict)**:
   Railway presents a valid certificate, and anything weaker accepts a spoofed
   origin.

   **`api.` and `search.` stay unproxied.** `apps/api/src/server.ts` pins
   `trustProxy` to exactly **one** hop, which is Railway's edge. Cloudflare's
   proxy would add a second, `request.ip` would resolve to Cloudflare rather
   than the caller, and every client would collapse into a single rate-limit
   bucket — so the global limiter trips for everyone at once. Raising it to `2`
   is a one-line change, but it has to be verified against a real request's
   `x-forwarded-for` chain first. Tracked in
   `followups/cloudflare-proxy-api-trustproxy.md`.

   Consequence of leaving `api.` unproxied: no `CF-IPCountry` header, so
   `GET /geo` falls through to browser language for locale selection. It
   already has that fallback.

   Adding these records does not disturb the Cloudflare Email Routing MX
   records on the apex and `in.nevarroapp.com`. Leave those alone.

4. **Variables** — see the tables below. `web` needs `VITE_API_URL` **and**
   `VITE_SEARCH_URL` (both consumed at build time; Railway passes service
   variables to matching Dockerfile ARGs). `api` and `worker` share most values —
   use Railway's shared variables. `search` shares `JWT_SECRET` + `DATABASE_URL`.

## Environment variables (api + worker)

Required to boot:

| Variable                                                                    | Value                                     |
| --------------------------------------------------------------------------- | ----------------------------------------- |
| `NODE_ENV`                                                                  | `production`                              |
| `DATABASE_URL`                                                              | reference the Postgres plugin             |
| `REDIS_URL`                                                                 | reference the Redis plugin                |
| `JWT_SECRET`                                                                | 32+ random chars — `openssl rand -hex 32` |
| `WEB_ORIGIN`                                                                | `https://nevarroapp.com`                  |
| `POSTMARK_INBOUND_SECRET`                                                   | from Postmark inbound webhook settings    |
| `R2_ACCOUNT_ID` / `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` / `R2_BUCKET` | Cloudflare R2                             |
| `COOKIE_DOMAIN`                                                             | `nevarroapp.com`                          |
| `COOKIE_SECURE`                                                             | `true`                                    |
| `API_PUBLIC_URL`                                                            | `https://api.nevarroapp.com`              |

Optional (features 503/no-op until set): `POSTMARK_SERVER_TOKEN`,
`POSTMARK_WEBHOOK_SECRET`, `EMAIL_UNSUBSCRIBE_SECRET`, `EMAIL_FROM_ADDRESS`,
`GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET`/`GOOGLE_REDIRECT_URI`,
`APPLE_SERVICES_ID`/`APPLE_TEAM_ID`/`APPLE_KEY_ID`/`APPLE_PRIVATE_KEY`/`APPLE_REDIRECT_URI`.

Web (build-time): `VITE_API_URL=https://api.nevarroapp.com`,
`VITE_SEARCH_URL=https://search.nevarroapp.com`. Both are **required** — a
production `vite build` fails without them (guard in `apps/web/vite.config.ts`)
so a deployed bundle can never fall back to a dev origin. Optional:
`VITE_PUBLIC_APP_URL` pins the origin used in user-facing links (referrals);
unset, those links use the page's own origin, which is correct in production.

## Environment variables (search)

| Variable           | Value                                                                                      |
| ------------------ | ------------------------------------------------------------------------------------------ |
| `JWT_SECRET`       | **same value as api** — it verifies the shared session cookie                              |
| `DATABASE_URL`     | reference the Postgres plugin (subscription memory)                                        |
| `WEB_ORIGIN`       | `https://nevarroapp.com` (CORS)                                                            |
| `SIGNUP_LIVE`      | `true` to attempt real Substack subscribes; omit/`false` else                              |
| `SEMANTIC_ENABLED` | `true` to blend model2vec semantic similarity into ranking (model is baked into the image) |

The search service must verify the cookie the api issues, so `JWT_SECRET` **must
match** between the two services (use a Railway shared variable). The web's
`fetch(..., { credentials: 'include' })` to `search.nevarroapp.com` requires the
session cookie to be sent cross-subdomain — set `COOKIE_DOMAIN=nevarroapp.com` on the
api (already required) so the cookie is valid for `*.nevarroapp.com`.

**Typesense** (search index) is a separate service and has its own guide:
[`TYPESENSE.md`](TYPESENSE.md). Both `api` and `search` need the shared
`TYPESENSE_*` variables to reach it; unset = both fall back gracefully (search
uses in-memory BM25, indexing no-ops), so it's optional to bring up first.

## After first deploy

- Point the Postmark inbound webhook at `https://api.nevarroapp.com/webhooks/postmark/inbound`.
- Update Google/Apple OAuth redirect URIs to the production API URL.
- Migrations apply automatically on every api boot (`prisma migrate deploy`
  in the container CMD) — no manual step, but a failed migration blocks the
  deploy, which is the safe failure mode.
- Keep the Playwright queue at concurrency 2 (`unsubscribe-workers.js`);
  size the worker service ≥ 1GB RAM.
- **Search service**: PageRank authority is recomputed from the citation graph
  on every boot (cheap), and the catalog merges seed + crawler-discovered
  newsletters at startup. Run the **crawler** as a Railway **cron** service
  (`python -m app.crawl.run`) — it reads recent issues from Postgres+R2,
  discovers newsletters, and persists them for the next boot. It needs the
  search env **plus** R2 creds: `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`,
  `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` (same values as the api).

## Local smoke test

```bash
docker build -f apps/api/Dockerfile -t flimsi-api .
docker run --rm -p 3000:3000 --env-file .env flimsi-api

docker build -f apps/web/Dockerfile \
  --build-arg VITE_API_URL=http://localhost:3000 \
  --build-arg VITE_SEARCH_URL=http://localhost:8090 -t flimsi-web .
docker run --rm -p 8080:8080 flimsi-web

# Search service (build context is its own dir)
docker build -t flimsi-search services/search
docker run --rm -p 8090:8090 -e JWT_SECRET=dev-secret-32-characters-minimum-ok flimsi-search
```

## Known limitation

The API runs from TypeScript source via `tsx` (a production dependency): the
workspace packages export `.ts` entry points, so a plain `node dist` build
can't resolve them. Tracked in `followups/deploy-pipeline-loose-ends.md`.
