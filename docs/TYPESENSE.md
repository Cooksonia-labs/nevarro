# Typesense in production (Railway)

Typesense backs two search paths:

- the **Python search service** (`services/search`) — the catalog `/discover`
  (indexed into the `newsletters` collection);
- the **Node API** (`apps/api`) — internal newsletter search that replaced
  DuckDuckGo (`/search/web`, `/search/autocomplete`), indexed into the
  `newsletter_issues` collection.

Both reach the **same** Typesense server. This guide covers deploying it on
Railway; the general service runbook is [`DEPLOY.md`](DEPLOY.md).

**Key principle — the index is derived, not the source of truth.** Every
document in Typesense is rebuildable: catalog docs from the seed + crawler,
edition docs from Postgres + R2. Losing the Typesense volume loses _nothing_
durable — you reindex. That shapes the storage, backup, and recovery choices
below (reindex-from-source is the primary recovery path).

---

## 1. Deployment options

### Option A — self-host on Railway (recommended)

Add a fifth service to the Nevarro project, from the official image, on the
project's **private network** (no public domain).

| Setting       | Value                                                               |
| ------------- | ------------------------------------------------------------------- |
| Source        | Docker image `typesense/typesense:27.1`                             |
| Start command | `--data-dir /data --api-key=$TYPESENSE_API_KEY --enable-cors=false` |
| Volume        | Railway Volume mounted at **`/data`** (see §3)                      |
| Networking    | **Private only** — do not add a public domain / TCP proxy (see §5)  |
| Healthcheck   | Path `/health`, port `8108`                                         |
| Internal host | `typesense.railway.internal` (Railway service DNS)                  |

The api + search services then point at it over the private network:
`TYPESENSE_HOST=typesense.railway.internal`, `TYPESENSE_PORT=8108`,
`TYPESENSE_PROTOCOL=http` (TLS isn't needed inside the private network),
`TYPESENSE_API_KEY=<shared secret>`.

### Option B — Typesense Cloud (managed)

Provision a cluster at cloud.typesense.org and set `TYPESENSE_HOST` to its host,
`TYPESENSE_PROTOCOL=https`, `TYPESENSE_PORT=443`, `TYPESENSE_API_KEY` to the
admin key. Trades cost for zero storage/backup/upgrade ops (Typesense Cloud does
§3–§4 for you). Everything else in this guide (keys, monitoring, app-side
fallback) still applies.

---

## 2. Environment variables

Set the **same** `TYPESENSE_*` values on **both** the `api` and `search`
services (use a Railway shared variable group). Leaving `TYPESENSE_HOST` unset
makes both services run without Typesense — the search service falls back to its
in-memory BM25 index and the api's indexing hook no-ops — so a misconfigured
deploy degrades instead of crashing.

| Variable                      | Service      | Value / default                                                     |
| ----------------------------- | ------------ | ------------------------------------------------------------------- |
| `TYPESENSE_HOST`              | api + search | `typesense.railway.internal` (A) or the Cloud host (B)              |
| `TYPESENSE_PORT`              | api + search | `8108` (A) / `443` (B)                                              |
| `TYPESENSE_PROTOCOL`          | api + search | `http` (A, private net) / `https` (B)                               |
| `TYPESENSE_API_KEY`           | api + search | **admin key** — a Railway **secret**, 32+ random chars (§5)         |
| `TYPESENSE_COLLECTION`        | search       | catalog collection, default `newsletters`                           |
| `TYPESENSE_ISSUES_COLLECTION` | search       | editions collection, default `newsletter_issues`                    |
| `TYPESENSE_EMBED_DIMENSIONS`  | search       | `0` (off). Set to a model's width to provision a vector field (§AI) |
| `TYPESENSE_API_KEY` (server)  | typesense    | the value the container starts with — same secret as above          |

On the **typesense** service itself, the `--api-key` in the start command must
equal the `TYPESENSE_API_KEY` the api/search send.

---

## 3. Persistent storage

Typesense keeps its on-disk index under `--data-dir` and **also holds the whole
index in RAM**. Two requirements:

- **Disk (volume).** Mount a Railway Volume at **`/data`**. Without it, the
  index is wiped on every redeploy/restart (you'd reindex each time — see §4;
  it works, but it's slow and briefly serves the fallback). Size for the index
  plus headroom for a snapshot, which transiently doubles on-disk size — start
  at **≥ 5 GB** and grow with document count.
- **RAM.** RAM must exceed the index size or Typesense OOMs. Start the service
  at **≥ 1 GB** and scale with the catalog + edition corpus. Monitor actual
  usage (§6) and bump before you're tight.

Both scale with `num_documents × indexed_fields`, not raw newsletter body size
(bodies are truncated at index time — see `MAX_BODY_CHARS`).

---

## 4. Backup & recovery

Because the index is **derived**, recovery is _reindex-from-source_, and that is
the primary strategy — RTO is minutes, RPO ≈ 0 (Postgres/catalog is the truth).

**Primary — reindex from source (no backup artifact needed):**

```bash
# Catalog collection (newsletters) — run in the search service:
python services/search/scripts/reindex.py --recreate

# Editions collection (newsletter_issues) — run in the api service:
pnpm --filter @nevarro/api exec tsx scripts/reindex-typesense.ts
```

Both are **idempotent upserts** (safe to re-run), so they double as the way to
rebuild after wiping/replacing the server or after a schema change.

**Automatic — the crawl job reindexes after it grows the catalog.** `python -m
app.crawl.run` discovers + harvests + enriches newsletters and then reindexes the
`newsletters` collection itself (when `TYPESENSE_HOST` is set), so newly found
newsletters become searchable without a manual reindex or a service restart. The
`reindex.py` script above stays the tool for a full rebuild (`--recreate`) or a
cold recovery.

**Secondary — Typesense snapshots** (faster restore for a large corpus):

```bash
# Point-in-time snapshot onto the persistent volume:
curl -X POST "http://$TYPESENSE_HOST:8108/operations/snapshot?snapshot_path=/data/snapshots/$(date +%F)" \
  -H "X-TYPESENSE-API-KEY: $TYPESENSE_API_KEY"
```

Schedule it as a Railway **cron** (reuse the crawler cron pattern in
[`DEPLOY.md`](DEPLOY.md)) and copy the snapshot off-box to **R2** (the project
already has `R2_*` creds) so it survives a volume loss. Restore by starting
Typesense with `--snapshot-path` pointing at a restored copy.

Managed **Typesense Cloud** takes automatic backups — you can skip this section
on Option B.

---

## 5. Security

**API key protection.** `TYPESENSE_API_KEY` is the **admin** key (full
read/write over every collection). Treat it like a database password:

- Store it as a Railway **secret** variable, shared only with `api`, `search`,
  and the `typesense` service. Never a build-time/`VITE_*` var.
- Rotate by generating a new admin key via the Typesense `keys` API, updating
  the shared variable, and redeploying.

**Frontend / backend separation.** The browser **never** talks to Typesense. It
calls the Node API / Python search service (authenticated by the `flimsi_session`
cookie); those backends hold the admin key and query Typesense server-to-server.
So the admin key never leaves the backend, and `--enable-cors=false` in
production (CORS is only on in dev compose for direct poking).

> If a future feature needs the browser to query Typesense directly, do **not**
> expose the admin key — mint a **scoped, search-only key** (`documents:search`
> action, optionally with an embedded `filter_by` to enforce per-user scoping)
> via the `keys` API and hand that to the client. Not needed today.

**Network access rules.**

- **Option A:** keep Typesense on Railway **private networking only** — no
  public domain, no TCP proxy. Only services in the same project resolve
  `typesense.railway.internal`, so `:8108` is unreachable from the internet.
- **Option B:** Typesense Cloud is public-by-DNS; security rests on the admin
  key secrecy + TLS (`https`). Use a dedicated key and rotate on exposure.
- Either way the app enforces auth **before** Typesense is ever queried
  (`require_session` / cookie), so search endpoints aren't an open proxy.

---

## 6. Monitoring

**Health checks.**

- Railway liveness: healthcheck path **`/health`** on the typesense service
  (unauthenticated `{ ok: true }`).
- App-level readiness: the search service's own `GET /health` returns
  `search_backend: "typesense" | "bm25"` — **alert if it reads `bm25` in
  production**, which means Typesense is unreachable and the service has fallen
  back to the in-memory index. The api validates the key on boot via an
  authenticated `collections().retrieve()` (a bad key or down server is logged),
  since `/health` itself is unauthenticated and won't catch an invalid key.

**Logging.** Typesense logs to stdout → captured by Railway. The api and search
log every Typesense failure as structured, non-fatal errors (indexing and search
are both graceful), so a spike in `typesense: failed to …` logs is the signal
that the server is unhealthy even while the app keeps serving.

**Failure recovery.** The system is designed to degrade, not fall over:

| Failure                        | Behaviour                                                                    |
| ------------------------------ | ---------------------------------------------------------------------------- |
| Typesense down at boot         | search service uses in-memory BM25 (`/discover` still works)                 |
| Typesense down at query time   | `/search/web` returns `status: "unavailable"`; `/discover` still answers     |
| Typesense down during indexing | `indexIssue`/`bulkIndexIssues` catch + log + return — issue creation is safe |
| Volume lost / server replaced  | start a fresh server, run the two reindex scripts (§4)                       |

Recovery is usually just **restart the Typesense service** (the volume rehydrates
the index). If the data is gone, reindex from source (§4).

---

## AI-readiness (embeddings)

`TYPESENSE_EMBED_DIMENSIONS` (and the Node `embedDimensions` schema option) are
`0`/off by default, so no embedding vector field is provisioned and no dimension
is committed. When wiring semantic search, set it to the chosen model's width and
**recreate** the collections (`--recreate` / the bulk reindexer) — adding a
vector field needs a rebuild. See `followups/typesense-ai-readiness.md`.
