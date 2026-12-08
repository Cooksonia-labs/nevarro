# Nevarro Search Service

Python · FastAPI. Owns newsletter discovery — keyword + semantic relevance and
PageRank authority over a growing catalog, **blended in one ranked list with an
internal search over the newsletters we've ingested** (Typesense) **and a live
internet search** (keyless DuckDuckGo, Brave with an API key) for open-web
breadth. Also serves the regional aggregator (region
/ popularity flag), subscription memory, and standing discovery alerts +
notifications. The web app's **"Add new"** tab calls this service directly; it
verifies the same `flimsi_session` cookie the Node API issues — ES256 under
`JWT_PUBLIC_KEY` (preferred: it can verify and cannot forge), or HS256 under the
shared `JWT_SECRET` on installs without signing keys. See `app/auth.py` and
`docs/SELF-HOSTING.md` → "Session signing keys".

Design: [`docs/superpowers/specs/2026-06-13-newsletter-search-engine-design.md`](../../docs/superpowers/specs/2026-06-13-newsletter-search-engine-design.md).

## Develop

```bash
cd services/search
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt

# Run the service (http://localhost:8090)
uvicorn app.main:app --reload --port 8090

# Test
pytest
```

## Endpoints

| Method | Path                           | Auth    | Notes                                                                             |
| ------ | ------------------------------ | ------- | --------------------------------------------------------------------------------- |
| GET    | `/health`                      | none    | Liveness + catalog size                                                           |
| GET    | `/regions`                     | none    | Distinct regions (busiest first) for filter chips                                 |
| GET    | `/discover?q=&limit=&region=`  | session | Ranked catalog search (+subscribed, region filter)                                |
| GET    | `/search/web?q=&limit=&scope=` | session | Internal newsletter search (Typesense), deduped vs the catalog. `scope=all\|mine` |
| GET    | `/search/autocomplete?q=`      | session | Type-ahead newsletter suggestions (Typesense prefix)                              |
| POST   | `/subscribe`                   | session | Remember + (gated) real provider signup                                           |
| POST   | `/unsubscribe`                 | session | Forget a subscription                                                             |
| GET    | `/subscriptions`               | session | The user's subscribed newsletters (enriched)                                      |
| GET    | `/alerts`                      | session | List standing discovery alerts                                                    |
| POST   | `/alerts`                      | session | Follow a query+region; seeds a first match                                        |
| DELETE | `/alerts/{id}`                 | session | Stop following                                                                    |
| GET    | `/notifications`               | session | Alert notifications + unread count                                                |
| POST   | `/notifications/read`          | session | Mark one (or all) notifications read                                              |

`/discover` (curated catalog) and `/search/web` (broader internal index of
ingested editions) are separate calls; the web client folds both into a single
list, so a user sees one set of results, not a "catalog" and a "web" section.

## Config

Env vars (all optional in dev): `JWT_PUBLIC_KEY` (public half of the API's
`JWT_SIGNING_KEY`) or `JWT_SECRET` (shared with the API; leave unset once the
public key is set),
`WEB_ORIGIN` (CORS), `DATABASE_URL` (subscription memory; in-memory fallback when
unset), `SIGNUP_LIVE` (default `false` — when `true`, `/subscribe` attempts a real
programmatic subscribe on supported providers; keep `false` in dev/CI),
`SEMANTIC_ENABLED` (default `false` — when `true`, blends model2vec semantic
similarity into ranking; the model is baked into the Docker image, so keep `false`
locally unless you've installed model2vec + fetched the model). The R2 vars
(`R2_*`) are only read by the crawl job, never the running service.

**Typesense (search backend).** When `TYPESENSE_HOST` is set the service indexes
the catalog into Typesense at startup and answers `/discover` from it (typo-tolerant
keyword, prefix search-as-you-type, region faceting that scale as the crawler grows
the catalog); `/search/web` + `/search/autocomplete` search the `newsletter_issues`
collection the Node API indexes. When unset it uses the in-memory BM25 index and
`/search/web` reports `configured: false`, so Typesense is optional in dev/CI.
Vars: `TYPESENSE_HOST`, `TYPESENSE_PORT` (default `8108`), `TYPESENSE_PROTOCOL`
(`http`/`https`), `TYPESENSE_API_KEY` (admin key — server-side only, never exposed
to the browser), `TYPESENSE_COLLECTION` (catalog, default `newsletters`),
`TYPESENSE_ISSUES_COLLECTION` (editions, default `newsletter_issues`),
`TYPESENSE_EMBED_DIMENSIONS` (default `0`/off — set to a model's width to provision
an embedding vector field for semantic search). The docker-compose `typesense`
service provides a local one. Out-of-band rebuilds (schema change, fresh server):
`python services/search/scripts/reindex.py [--recreate]`.

**Production deploy:** see [`docs/TYPESENSE.md`](../../docs/TYPESENSE.md) for the
Railway setup — private networking, persistent volume, API-key protection,
backup/reindex, and monitoring.

## Status

Catalog search (`/discover`) runs on **Typesense** when configured
(`TYPESENSE_HOST`), else the in-memory index. The in-memory ranking blends three
signals: BM25 keyword relevance, model2vec semantic similarity (gated by
`SEMANTIC_ENABLED`), and PageRank authority over the citation graph. The
Typesense path uses typo-tolerant keyword + prefix matching with an
authority+popularity tiebreak baked in at index time; **semantic (model2vec)
blending isn't wired into the Typesense path yet** — that's a follow-up (a vector
field; the schema is already provisioned via `TYPESENSE_EMBED_DIMENSIONS`), so
enable semantic on the in-memory fallback for now. `/search/web` searches the
internal `newsletter_issues` index (Typesense — ingested editions, grouped by
sender, typo-tolerant), deduped against the catalog. **Open-web breadth comes
from the crawler-grown catalog (`/discover`), not a live third-party web
search** — DuckDuckGo was retired once the crawler + Typesense catalog took over
(see `docs/superpowers/specs/2026-07-19-crawler-replaces-duckduckgo-design.md`).
`/search/autocomplete` and `scope=mine` stay internal-only. Subscribe/unsubscribe with
memory; subscribe has no forwarding-address step — provider auto-signup is real
for Substack + Ghost (pluggable registry), prefilled handoff elsewhere.
Regional aggregator + standing alerts/notifications are live. Catalog crawler core
is done; its R2 issue-HTML adapter + schedule, and the Railway deploy, are the
remaining work — see `followups/newsletter-search-engine-loose-ends.md`.
