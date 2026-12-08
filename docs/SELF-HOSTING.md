# Self-hosting Nevarro

This guide covers running your own copy of Nevarro in production. For local development, the
[README](../README.md#quick-start-local-development) is all you need.

> **Status.** The hosted service at nevarroapp.com runs exactly these containers on Railway, so
> the images and configuration below are exercised in production every day. What is _not_ yet
> packaged is a one-command production stack: you assemble the services yourself on the platform
> of your choice. Contributions that make this easier (a production `docker-compose`, a Helm
> chart) are welcome.

---

## What you run

| Service     | Built from                                   | Build context     | Needs                                                |
| ----------- | -------------------------------------------- | ----------------- | ---------------------------------------------------- |
| `api`       | `apps/api/Dockerfile`                        | repo root         | Postgres, Redis, object storage                      |
| `worker`    | `apps/api/Dockerfile.worker`                 | repo root         | Same as `api` (same env vars)                        |
| `web`       | `apps/web/Dockerfile` (static SPA via Caddy) | repo root         | Build args only                                      |
| `search`    | `services/search/Dockerfile`                 | `services/search` | Postgres; `JWT_PUBLIC_KEY` from `api`'s signing key  |
| `typesense` | public image `typesense/typesense`           | —                 | Optional; a volume. See [TYPESENSE.md](TYPESENSE.md) |

Plus managed or self-run infrastructure:

- **PostgreSQL 16 with the `pgvector` extension** (the `pgvector/pgvector:pg16` image works).
- **Redis 7** for BullMQ queues and rate limiting.
- **S3-compatible object storage** for newsletter bodies. Cloudflare R2 is what production uses;
  MinIO works (set `R2_ENDPOINT`, as `docker-compose.yml` does for development).
- **A mail domain you control** to receive newsletters (see [Receiving mail](#receiving-mail)).
- **Outbound email** (optional) for digests, password resets and notifications: a Postmark
  server token. Without one those features log instead of sending.

The `api` container runs `prisma migrate deploy` on boot, so migrations apply themselves.
Health checks: `GET /ready` on `api` (fails when the database is unreachable), `GET /health` on
`search`. Do not point a platform health check at `api`'s `/health`: it answers 200 even with a
dead database, by design.

## Domains and cookies

The simplest layout puts everything under one registrable domain:

| Host                 | Service           |
| -------------------- | ----------------- |
| `example.com`        | `web`             |
| `api.example.com`    | `api`             |
| `search.example.com` | `search`          |
| `in.example.com`     | inbound mail (MX) |

Set `COOKIE_DOMAIN=example.com` so the session cookie reaches both `api.` and `search.`, and
`COOKIE_SECURE=true`.

**Proxies.** The API trusts exactly one proxy hop in front of it
(`apps/api/src/trust-proxy.ts`). If you put a CDN _and_ a load balancer in front of `api` or
`search`, raise that count to match, or every client lands in one rate-limit bucket.

## Environment

Every variable is documented in [`.env.example`](../.env.example). The minimum for a working
production instance:

### `api` and `worker`

| Variable                                                                 | Value                                                                                                            |
| ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`                                                               | `production`                                                                                                     |
| `DATABASE_URL`                                                           | Postgres connection string                                                                                       |
| `REDIS_URL`                                                              | Redis connection string                                                                                          |
| `JWT_SECRET`                                                             | 32+ random characters (`openssl rand -hex 32`)                                                                   |
| `JWT_SIGNING_KEY`                                                        | Recommended. P-256 private key from `pnpm --filter @nevarro/api jwt-keygen`; see "Session signing keys" below    |
| `WEB_ORIGIN`                                                             | `https://example.com`                                                                                            |
| `API_PUBLIC_URL`                                                         | `https://api.example.com`                                                                                        |
| `COOKIE_DOMAIN` / `COOKIE_SECURE`                                        | `example.com` / `true`                                                                                           |
| `INBOUND_DOMAIN`                                                         | `in.example.com` — **defaults to the upstream domain, so always set it**                                         |
| `POSTMARK_INBOUND_SECRET`                                                | A random secret (required even if you use another inbound provider)                                              |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` | Object storage credentials                                                                                       |
| `R2_ENDPOINT`                                                            | Your S3 endpoint, if not Cloudflare R2. Production refuses a `localhost` value, so a MinIO needs a real hostname |
| `SEARCH_SERVICE_URL`                                                     | Internal URL of the `search` service, used for publisher signup (also refused as `localhost` in production)      |
| `EMAIL_FROM_ADDRESS`                                                     | `Your Name <hello@example.com>` — defaults to upstream                                                           |

Optional features switch on when their variables are set: outbound mail (`POSTMARK_SERVER_TOKEN`,
`EMAIL_UNSUBSCRIBE_SECRET`), Google and Apple sign-in, web push (`VAPID_*`), Typesense
(`TYPESENSE_*`) and AI (`AI_PROVIDER` plus `ANTHROPIC_API_KEY` or `GEMINI_API_KEY`; see
[AI_ACTIVATION.md](AI_ACTIVATION.md)). Production refuses `AI_PROVIDER=fake`.

### `search`

`JWT_PUBLIC_KEY` (the public half of `api`'s signing key), `DATABASE_URL`, `WEB_ORIGIN`, and
optionally the `TYPESENSE_*` variables. See [services/search/README.md](../services/search/README.md).
An install without signing keys gives `search` the same `JWT_SECRET` as `api` instead — this
works, but see below for why it is worth moving off.

### Session signing keys

`search` verifies the session cookie `api` issues. Under the original HS256 scheme it needs
`JWT_SECRET` to do so, and a service holding that secret can also **mint** a session for any
user: a compromise of `search` would be account takeover everywhere. With a signing key, `api`
signs ES256 and `search` holds only the public key, which can verify and cannot sign.

A new install can start there: run `pnpm --filter @nevarro/api jwt-keygen`, set
`JWT_SIGNING_KEY` and `JWT_ACCEPT_HS256=false` on `api` and `worker`, set `JWT_PUBLIC_KEY` on
`search`, and don't give `search` a `JWT_SECRET` at all.

Moving an existing install over without signing anyone out takes three deploys, in this order:

1. **`api` and `worker`:** set `JWT_SIGNING_KEY`, leave `JWT_ACCEPT_HS256=true`. New sessions are
   ES256; existing HS256 sessions keep working.
2. **`search`:** set `JWT_PUBLIC_KEY` and remove `JWT_SECRET`. It now verifies ES256 only, so a
   reader still holding an HS256 session gets a 401 from search until they next sign in — the
   app itself keeps working for them.
3. **After the longest-lived HS256 token has expired** (`JWT_EXPIRES_IN`, longer with "remember
   me", and 90 days for browser-extension tokens): set `JWT_ACCEPT_HS256=false` on `api` and
   `worker`, and rotate `JWT_SECRET`, which then signs nothing.

Both services refuse to boot with a key they cannot read, and `api` refuses
`JWT_ACCEPT_HS256=false` without a signing key.

### `web` (build arguments, baked in at build time)

| Build arg             | Value                                             |
| --------------------- | ------------------------------------------------- |
| `VITE_API_URL`        | `https://api.example.com` — required              |
| `VITE_SEARCH_URL`     | `https://search.example.com` — required           |
| `VITE_PUBLIC_APP_URL` | Optional; pins the origin used in links you share |
| `VITE_POSTHOG_KEY`    | Optional; leave unset for no analytics at all     |

Changing a `VITE_*` value needs a **rebuild** of `web`; restarting it serves the old bundle.

## Receiving mail

Each account gets an address at `INBOUND_DOMAIN`. Mail for that domain has to reach the API's
inbound webhook. Three paths are implemented (see [RECEIVING-NEWSLETTERS.md](RECEIVING-NEWSLETTERS.md)
and [ADR 0003](architecture/decisions/0003-inbound-webhook-auth.md)):

- **Cloudflare Email Routing + the Email Worker** in `services/email-worker` (what production
  uses). Set `CLOUDFLARE_INBOUND_SECRET` on `api`, the same value as the worker's
  `INBOUND_TOKEN` secret, and point `NEVARRO_API_BASE` in `wrangler.jsonc` at your API.
- **Postmark inbound**, authenticated with `POSTMARK_INBOUND_SECRET`.
- **Amazon SES** via SNS, with `SES_INBOUND_SECRET` and `SES_INBOUND_TOPIC_ARN`.

Without inbound mail, readers can still use RSS-backed subscriptions, web clips and the
directory; issues delivered by email will not arrive.

## Making it yours

The code is AGPL-3.0, but the Nevarro name and logo are not licensed with it
([TRADEMARKS.md](../TRADEMARKS.md)). A public instance should:

1. **Point the source link at your fork.** Set `SOURCE_REPO_URL` in
   `apps/web/src/lib/paywall.ts`. AGPL §13 requires a network service running modified code to
   offer its users the source; the footer and account menu link there.
2. **Rebrand.** Replace the name, logo (`packages/ui/src/brand/`, `apps/web/public/`) and
   `CANONICAL_ORIGIN` in `apps/web/src/lib/config.ts`.
3. **Replace the marketing and legal pages.** The landing, comparison, Terms and Privacy pages
   under `apps/web/src/pages/marketing/` and `apps/web/src/pages/compare/` describe the
   nevarroapp.com service and its operator. They are not terms you can adopt as-is.
4. **Review the remaining upstream references**: `apps/web/public/robots.txt`, the email brand in
   `packages/email/src/brand.ts`, the support addresses in `apps/api/src/services/`, and the
   crawler user-agent strings that name nevarroapp.com. `git grep nevarroapp.com` lists them.

## Updating

Pull `main`, rebuild all four images, and deploy `api` first: it applies database migrations on
boot, and the other services expect the migrated schema.
