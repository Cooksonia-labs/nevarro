# Newsletter Search Engine ("Add new") — Design

**Status: Draft for review** · 2026-06-13 · branch `feat/newsletter-search-engine`

A Google-style discovery surface for newsletters: a prominent **"Add new"** tab in the
inbox where you type a keyword, see ranked newsletters, and subscribe/unsubscribe in one
click — with the app remembering what you're subscribed to. Search and ranking are owned
by a **Python** service (FastAPI). This is a multi-PR system; this spec is the whole
destination, and the Phasing section breaks it into shippable PRs.

## Honest scope (read this first)

Two parts of the ask have hard real-world limits. The design accommodates them rather
than pretending they don't exist:

1. **"All newsletters in the world."** The _ranking algorithm_ is fully real (BM25 +
   semantic + PageRank). The _index_ starts from a curated seed plus every sender Flimsi
   has seen, then **grows by crawling the links inside newsletter issues we already
   store** (newsletters cite newsletters → discover more). It reaches "most newsletters
   worth finding" and compounds over time — it is not a guaranteed copy of every
   newsletter on Earth (no index is). Growth is honest and bounded by what the crawler
   reaches.
2. **Real auto-signup.** Server-side subscribe is real for newsletters on major providers
   with known subscribe mechanisms (Substack, beehiiv, Ghost, ConvertKit, Buttondown).
   For everything else, one click records the subscription in Flimsi and hands off a
   prefilled signup with the user's `@flimsi.app` forwarding address. We never report
   "subscribed" for a signup that didn't actually happen — state reflects reality
   (`subscribed` vs `signup_pending`).

## Architecture

```
        ┌─────────────┐     search/discover (read)      ┌──────────────────────┐
Browser │  apps/web   │ ───────────────────────────────▶│  services/search     │
(Safari, │  "Add new" │     subscribe / unsubscribe      │  (Python · FastAPI)  │
 Chrome) │    tab      │ ───────────────────────────────▶│                      │
        └─────────────┘                                  │  • catalog + index    │
              │                                          │  • BM25 + vector      │
              │ session cookie (HS256 JWT)               │  • PageRank (graph)   │
              ▼                                          │  • crawler/expander   │
        verified in Python via PyJWT (shared JWT_SECRET) │  • provider signup    │
                                                         └──────────┬───────────┘
                                                                    │ reads issues/senders
                                                                    │ writes catalog + subs
                                                                    ▼
                                                         ┌──────────────────────┐
                                                         │ PostgreSQL (shared)   │
                                                         │ + pgvector            │
                                                         └──────────────────────┘
```

The web app calls the Python service **directly** (per decision). The Python service:

- **Verifies the session itself** — reads the `flimsi_session` cookie, verifies the HS256
  JWT with the shared `JWT_SECRET` (mirrors `apps/api/src/utils/tokens.ts`). No dependence
  on the Node API for auth.
- **Shares the Postgres database** — reads `newsletter_senders` and issue metadata to
  build the catalog and citation graph; owns new tables for the catalog, link graph, and
  PageRank scores; writes `subscriptions` rows for "memory."
- **CORS** allows the web origin with credentials.

### Why a separate service, not Node

Python is a hard requirement. A standalone FastAPI service keeps the search/ranking/crawl
stack (numpy, networkx, rank-bm25, sentence-transformers) entirely in Python and out of
the Node runtime. It deploys as a 4th Railway service (`services/search/Dockerfile`).

## The search engine (Python)

Ranking is a product of **relevance × authority**, the classic search formulation:

- **Keyword relevance — BM25.** An inverted index over each newsletter's name, domain,
  category, and description. `rank-bm25` (or a compact custom implementation) scores the
  query against every catalog doc.
- **Semantic relevance — vectors.** A small sentence-transformers model
  (`all-MiniLM-L6-v2`, 384-d) embeds newsletter text at index time and the query at search
  time; cosine similarity via pgvector. This is a **new text embedding**, distinct from the
  existing collaborative-filtering `embedding` column on `newsletter_senders` (which is
  co-occurrence-based, not semantic).
- **Authority — PageRank.** Newsletters link to each other inside their issues. We already
  store sanitized issue HTML. A background job extracts outbound links from stored issues,
  resolves them to catalog newsletters (by domain), builds a directed **citation graph**,
  and runs PageRank (`networkx` or power iteration). Each newsletter gets a stored
  `pagerank` score. A newsletter many others cite ranks higher — Google's original insight,
  over a graph we can actually compute.
- **Final score** = `w1·bm25_norm + w2·semantic + w3·pagerank`, weights tunable and
  unit-tested. Subscribed newsletters are de-prioritized or badged (you already have them).

### Catalog growth (the crawler)

- **Seed**: a curated JSON of well-known newsletters (name, domain, signup_url, provider,
  category, description) committed to the repo.
- **Seen senders**: every `newsletter_senders` row Flimsi has encountered is folded in.
- **Expander**: a bounded crawler walks the outbound links already extracted from stored
  issues, detects newsletter signup pages (provider fingerprints: `*.substack.com`,
  beehiiv, Ghost meta tags, ConvertKit, Buttondown), and enriches the catalog with new
  entries. Politeness: per-domain rate limit, `robots.txt` respected, dedupe by domain.
  This is how the index grows toward "the whole world" honestly.

## Subscribe / unsubscribe + memory

- **Memory** = the existing `subscriptions` table (`userId` × `senderId`, `status`,
  `unsubState`). The catalog maps each newsletter to a `newsletter_senders` row (creating a
  placeholder sender when one doesn't exist yet), so a discovered subscription shows up in
  the inbox and cost views.
- **Subscribe (one click):**
  1. Upsert/activate the `subscriptions` row → instant "memory."
  2. If the newsletter's provider supports programmatic subscribe, the Python service
     submits the user's forwarding address server-side → `status = subscribed`.
  3. Otherwise → `status = signup_pending`, and the UI surfaces the prefilled signup link +
     forwarding address for a one-time handoff.
- **Unsubscribe (one click):** reuses the existing **3-tier cascade** (RFC 8058 → mailto →
  Playwright) already built in the Node API. The Python service calls that endpoint
  server-to-server (or the web calls it directly for unsubscribe), so we don't duplicate
  that logic.
- Search results show live subscribed state from the `subscriptions` table.

## The "Add new" tab (web)

- A prominent, visually distinct entry in the inbox tab strip
  (`apps/web/src/components/inbox/InboxToolbar.tsx`) — styled to stand out from the
  Inbox/Saved/Snoozed/Archived/All filters (it's an action, not a filter), e.g. an accent
  "+ Add new" pill.
- Opens a discovery surface: a big search box (Google-style), debounced keyword search
  against the Python service, ranked result cards (name, description, category, frequency,
  authority signal) each with a one-click Subscribe / Unsubscribe button reflecting current
  state. Empty state, loading skeletons, and error state reuse the `@nevarro/ui` primitives.
- New hooks in `@nevarro/hooks` (`useNewsletterSearch`, `useToggleNewsletterSubscription`)
  talk to the Python service; types in `@nevarro/api-client`.

## Data model (new tables, owned by the search service)

- `catalog_newsletter` — id, name, domain (unique), signup_url, provider, category,
  description, text_embedding (vector 384), pagerank (float), sender_id (FK → existing
  `newsletter_senders`, nullable), source (seed|seen|crawled), timestamps.
- `catalog_link` — directed edge: from_newsletter_id → to_newsletter_id, weight (citation
  count). Feeds PageRank.
- `catalog_crawl_queue` — discovered domains pending enrichment, with per-domain
  rate-limit bookkeeping.

Migrations: the Python service manages its own tables (Alembic), separate from Prisma's
migration history, in the same database. Prisma ignores them.

## Deployment

- `services/search/Dockerfile` — Python 3.12 + FastAPI + uvicorn; model weights baked or
  fetched at build. A 4th Railway service. `docs/DEPLOY.md` gains a section.
- Env: `DATABASE_URL` (shared), `JWT_SECRET` (shared, for session verify), `WEB_ORIGIN`
  (CORS). Web build gains `VITE_SEARCH_URL`.
- The PageRank rebuild + crawler run as scheduled jobs (cron in the service, or a Railway
  cron service).

## Testing

- Python: pytest — BM25 ranking, semantic similarity, PageRank on a known toy graph
  (verifiable scores), provider-fingerprint detection, JWT session verification (valid /
  expired / tampered), subscribe state transitions.
- Web: Vitest — search surface renders results, one-click toggle calls the hook, subscribed
  state reflected; the "Add new" tab opens the surface.
- An end-to-end smoke: keyword → results → subscribe → appears in subscriptions.

## Phasing (PR by PR)

1. **Python service skeleton** — FastAPI app, `services/search/`, health check, JWT
   session verification, CORS, Dockerfile, Postgres connection. No search yet.
2. **Catalog + keyword search** — seed JSON + fold in seen senders; Alembic tables; BM25
   inverted index; `GET /discover?q=` returns ranked results. pytest.
3. **Semantic ranking** — sentence-transformers text embeddings; blend BM25 + vector.
4. **"Add new" tab + subscribe/unsubscribe** — web surface, hooks, types; one-click
   subscribe (track + provider-or-handoff), unsubscribe via existing cascade; memory.
5. **PageRank** — link extraction from stored issues, citation graph, PageRank job, blend
   into final score.
6. **Crawler/expander** — bounded discovery from issue links, provider fingerprints,
   politeness; catalog grows.
7. **Provider auto-signup** — real server-side subscribe for Substack/beehiiv/Ghost/
   ConvertKit/Buttondown; `signup_pending` fallback elsewhere.
8. **Deploy** — Railway service, env, cron jobs, `docs/DEPLOY.md`.

Each PR is independently green (lint/typecheck/tests) and merges to `main` before the next.

## Out of scope (v1)

- A literally-exhaustive index of every newsletter on Earth.
- Auto-signup on arbitrary non-provider sites.
- Personalized search ranking per user (uses global authority + relevance; the existing
  per-user recommendations system stays separate).
