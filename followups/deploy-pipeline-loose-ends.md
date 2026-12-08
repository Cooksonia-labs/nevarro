# Deploy pipeline (Railway) — loose ends

**Status: Open** — Dockerfiles + runbook landed (`docs/DEPLOY.md`); the Railway
project itself is dashboard work only the account owner can do.

## What's done

- `apps/api/Dockerfile` (Fastify api, migrations on boot), `apps/api/Dockerfile.worker`
  (BullMQ + Playwright Chromium), `apps/web/Dockerfile` + `Caddyfile` (static SPA),
  root `.dockerignore`. All build from the repo root context.
- `pnpm start` fixed — it pointed at `node dist/index.js`, which has been broken
  since the tsconfig moved to `rootDir: "../.."` (the file was a stale May artifact;
  a clean `tsc` build emits `dist/apps/api/src/index.js`). Prod now runs `tsx
src/index.ts`; `tsx` + `prisma` moved to dependencies. New `start:worker` script.
- Pipeline shape: Railway GitHub integration, "wait for check suites" gating
  deploys on the existing CI workflow. No deploy tokens in GitHub needed.
- **Production config guard** (`assertProductionReady` in `apps/api/src/config.ts`,
  called at boot in `index.ts`): on `NODE_ENV=production`, fails fast with a clear
  message if cookies aren't secure or origins/cookie-domain still point at
  localhost — so a misconfigured deploy can't silently boot insecure. Unit-tested.
- **API Docker `HEALTHCHECK`** (node-based `/health` probe; no curl/wget needed on
  the slim base) so orchestrators see real liveness.

## What's not

- **Account-side setup** (user): create the Railway project, Postgres + Redis
  plugins, three services with `RAILWAY_DOCKERFILE_PATH`, env vars, domains
  (`api.flimsi.app`, `app.flimsi.app`), Postmark webhook URL, OAuth redirect
  URIs. Checklist in `docs/DEPLOY.md`.
- **No compiled production build.** `@nevarro/email` (and the other workspace
  packages) export `.ts` entry points, so plain `node dist` cannot resolve them
  — that's why prod runs tsx. Proper fix: build each consumed package with real
  `exports`, or bundle the API (esbuild/tsup). Also remove the stale-prone
  `build: tsc` + `rootDir: "../.."` arrangement.
- **No staging environment.** Railway PR environments can provide this later.
- **Web image untested against a real domain** (cookie domain + CORS need the
  production origins to verify end-to-end).
- Worker image is large (Chromium); fine for now, slim later if it matters.
