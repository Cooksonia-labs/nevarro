# Newsletter search engine ("Add new") — loose ends

**Status: Open (all 8 phases built; integration + account-side remain)** — Phases
1–8 all built/merged (Phase 3 semantic embeddings on `feat/search-semantic`).
Remaining: schedule the crawl cron + account-side Railway deploy (the search
service). Branch protection is now **enabled** (repo on Cooksonia-labs org). The
inbox/cost reconciliation is **handled**: real subscriptions materialize via
ingestion when issues arrive, and catalog subscriptions before that show in a
"Following (not yet receiving)" section on the Subscriptions page (reads the
search service; no placeholder senders). Design:
[`docs/superpowers/specs/2026-06-13-newsletter-search-engine-design.md`](../docs/superpowers/specs/2026-06-13-newsletter-search-engine-design.md).

## Subscribe now populates the inbox (2026-06-23)

The previous gap — "subscribe from Add new, nothing appears in the inbox" — is
**closed**. Subscribing now also calls the Node API `POST /subscriptions/materialize`
(`apps/api/src/services/newsletter-seed-service.ts`), which:

- upserts a real `NewsletterSender` + `Subscription` (so it's in the inbox + cost
  views immediately, not just the search service's catalog memory), and
- seeds recent **readable** issues from the newsletter's public RSS/Atom feed
  (`newsletter-feed.ts`, no XML dep), sanitized + stored exactly like an inbound
  email (`sanitizeEmailHtml` + `storageKeysFor`). Best-effort: no findable feed →
  subscription still stands with `issuesSeeded: 0`.

Also fixed: `Subscriptions.tsx` hid the "Following (not yet receiving)" section
whenever the user had zero cost-bearing subscriptions (the exact fresh-user case),
so a new follow appeared nowhere — now rendered in the empty state too.

**Remaining loose ends here:**

- **Sender de-dup vs. real email.** The materialized sender uses a synthetic
  `feed+<domain>@discovered.flimsi.local` address; when a forwarded email later
  arrives from the same newsletter, ingestion creates its own sender → two rows
  for one domain. Harmless (inbox shows both) but a reconciliation pass should
  merge them.
- **Feed coverage.** Substack/Beehiiv/Ghost expose `/feed`; paywalled or
  feedless newsletters seed 0 (still subscribed, fills in as emails arrive).
- The catalog "memory" subscribe (search service) still runs in parallel and
  drives the discovery "Subscribed" badge.

## What's done (this PR)

- **Python FastAPI search service** (`services/search/`): JWT session verification
  (HS256, shared `JWT_SECRET`, via PyJWT), CORS for the web origin, `/health`,
  Dockerfile, pytest (15 tests), CI job (`test-search`).
- **Catalog + BM25 keyword search**: 30-newsletter curated seed, inverted-index BM25,
  `GET /discover?q=&limit=` returning ranked results. PageRank term already wired into
  the blended score (weight 0.3) so Phase 5 drops in cleanly.
- **"Add new" tab** (web): accent pill in the inbox toolbar → full discovery surface
  (debounced search box, ranked result cards, loading/empty/error states). `useNewsletterSearch`
  hook (`@nevarro/hooks`) calls the service directly with credentials; types in `@nevarro/api-client`.
  Verified end-to-end in the browser (login → Add new → "finance" → ranked results).
- Subscribe button currently opens the provider signup URL in a new tab (honest, real) —
  one-click _with memory_ is Phase 4 below.

## What's not (remaining phases)

3. **Semantic ranking** — sentence-transformers text embeddings blended with BM25.
   Deferred partly because it pulls torch (~big image); revisit weight vs. value.
4. **Subscribe/unsubscribe with memory** — write `subscriptions` rows so the app
   remembers (the spec's core "memory"), reflect subscribed state in results, unsubscribe
   via the existing 3-tier cascade. Needs the catalog↔`newsletter_senders` mapping and a
   write path (Python → shared Postgres, or via the Node API).
5. **PageRank** — extract cross-newsletter links from stored issue HTML, build the citation
   graph, run PageRank, populate `Newsletter.pagerank` (the blend already consumes it).
6. ~~**Crawler/expander**~~ — **DONE** (`feat/newsletter-crawler` + `feat/crawler-r2-adapter`).
   Pure tested pipeline (`crawl/extract.py`, `providers.py`, `expander.py`, `job.py`) **plus**
   the live wiring: `crawl/loader.py` reads recent issues from Postgres (`newsletter_issues`
   ⋈ `newsletter_senders`) and fetches sanitized HTML from R2 (boto3, S3-compatible — DB
   query + object fetch both injected, unit-tested with fakes); `crawl/store.py` persists
   discovered newsletters in `search_catalog_newsletter` (verified against the dev DB);
   `crawl/run.py` (`python -m app.crawl.run`) runs the crawl + persists; the service merges
   seed + persisted discoveries at startup. **Remaining**: schedule `run.py` as a Railway
   cron, and robots.txt / per-domain rate-limit politeness for any outward fetching (the
   loader only reads our own R2, so no external fetch yet).
7. ~~**Provider auto-signup**~~ — **DONE (honestly scoped)** (`feat/newsletter-provider-signup`).
   `app/signup.py` attempts a real programmatic subscribe where a no-auth path exists
   (**Substack**'s free-subscribe endpoint); all other providers return `signup_pending`
   because they need per-publication API keys / form ids we don't have — so the UI hands
   the user a prefilled signup link. State always reflects reality (never a fake
   "subscribed"). Live network calls are gated behind `SIGNUP_LIVE` (off in dev/CI; on in
   prod) so nothing fires real subscribes during tests; `/subscribe` returns
   `signupStatus` + `signupUrl`. 5 tests (fake HTTP). **Open**: beehiiv/Ghost/ConvertKit/
   Buttondown programmatic paths (need per-publication config); the web could surface
   `signupStatus` more prominently (today the handoff link is always present).
8. ~~**Deploy**~~ — **DONE (config-complete)** (`feat/search-deploy`). `services/search/Dockerfile`
   builds (379MB) and smoke-boots; `docs/DEPLOY.md` documents the 4th Railway service (root
   dir `services/search`, healthcheck `/health`, env `JWT_SECRET`/`DATABASE_URL`/`WEB_ORIGIN`/
   `SIGNUP_LIVE`, cross-subdomain cookie note); web Dockerfile bakes `VITE_SEARCH_URL`.
   **Account-side remaining** (same blocker as branch protection — repo not yet on the Pro
   account): create the Railway service, set env + `search.flimsi.app` domain. Crawler cron
   waits on the R2 adapter (phase 6 integration).

## Honest limits (from the spec, unchanged)

- The index **grows toward** "all newsletters" via the crawler; it is not a guaranteed
  copy of every newsletter on Earth.
- Auto-signup is real for major providers; clean prefilled handoff elsewhere — state
  always reflects reality, never a fake "subscribed."

## Run locally

```bash
cd services/search && python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt && pytest
JWT_SECRET="<same as apps/api dev>" uvicorn app.main:app --port 8090
# web reads VITE_SEARCH_URL (defaults to http://localhost:8090)
```
