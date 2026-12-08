"""Crawl entrypoint — run as a scheduled job: `python -m app.crawl.run`.

Reads recent stored issues from Postgres+R2, discovers newsletters and citation
edges, persists newly-discovered newsletters so they survive into the next boot's
catalog, and logs a summary. PageRank is recomputed in `run_crawl`; the persisted
discoveries are folded into the catalog at service startup (see `app.main`).
"""

from __future__ import annotations

import logging
import sys

from ..analytics import PostgresSearchAnalyticsStore
from ..pg import DirectConnection
from ..catalog import load_seed_catalog
from ..config import get_settings
from .enrich import PageFetcher, enrich_domains
from .expander import DiscoveredNewsletter
from .job import run_crawl
from .loader import build_issue_loader
from .sources import (
    build_polite_fetcher,
    build_render_fetcher,
    harvest_everything,
    harvest_topic_searches,
    harvest_web_lists,
)
from .store import PostgresDiscoveredStore

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("crawl")

# How many not-yet-enriched newsletters to fetch + enrich per run. Set high so a
# single crawl can process a full internet-wide harvest (Substack + beehiiv +
# Ghost + …) in one pass; enrichment is still paced (`_ENRICH_MIN_INTERVAL` +
# 429 backoff) so "high cap" means "don't leave newsletters unenriched for days",
# not "hammer". Anything beyond the cap is picked up on the next run.
ENRICH_BATCH = 10_000
# How many queued discovery targets (queries users searched that returned little)
# to harvest per run. The self-improving loop: search demand pulls the catalog.
_DISCOVERY_BATCH = 50
_FETCH_TIMEOUT = 8.0
_UA = "NevarroNewsletterCrawler/1.0 (+https://nevarroapp.com)"
# Enrichment fetches many newsletter homepages in a row; a big share sit on the
# same platform (Substack) which rate-limits hard. A small global gap + a few
# exponential-backoff retries on 429 keep the enrichment success rate high.
_ENRICH_MIN_INTERVAL = 0.4
_ENRICH_ATTEMPTS = 3
_ENRICH_429_BACKOFF = 2.5


def _build_page_fetcher() -> PageFetcher:
    """A polite HTML fetcher for enrichment: GET https://{domain}/, short timeout,
    identifying UA, follow redirects. Throttles between requests and retries on 429
    with exponential backoff so a platform's rate-limit doesn't leave newsletters
    unenriched. Returns "" for non-2xx or non-HTML so a bad page is left alone."""
    import time

    import httpx

    client = httpx.Client(
        timeout=_FETCH_TIMEOUT,
        follow_redirects=True,
        headers={"User-Agent": _UA, "Accept": "text/html"},
    )
    last = 0.0

    def fetch(domain: str) -> str:
        nonlocal last
        url = f"https://{domain}/"
        for attempt in range(_ENRICH_ATTEMPTS):
            gap = _ENRICH_MIN_INTERVAL - (time.monotonic() - last)
            if gap > 0:
                time.sleep(gap)
            res = client.get(url)
            last = time.monotonic()
            if res.status_code == 429 and attempt < _ENRICH_ATTEMPTS - 1:
                time.sleep(_ENRICH_429_BACKOFF * (2**attempt))
                continue
            break
        res.raise_for_status()
        if "html" not in res.headers.get("content-type", "").lower():
            return ""
        return res.text

    return fetch


def _build_web_fetcher() -> PageFetcher:
    """Fetcher for web-list harvesting. Unlike the enrichment fetcher it accepts
    `text/*` (curated lists are raw markdown = `text/plain`, not HTML) and never
    raises — a dead list URL or an unreachable candidate homepage just yields "".
    Follows redirects so a list's shortened / redirecting link resolves to the real
    newsletter before we fingerprint it."""
    import httpx

    client = httpx.Client(
        timeout=_FETCH_TIMEOUT,
        follow_redirects=True,
        headers={"User-Agent": _UA, "Accept": "text/html, text/plain, text/markdown"},
    )

    def fetch(url: str) -> str:
        try:
            res = client.get(url)
        except Exception:
            return ""
        if res.status_code != 200:
            return ""
        ctype = res.headers.get("content-type", "").lower()
        if "text/" not in ctype and "markdown" not in ctype:
            return ""
        return res.text

    return fetch


def _reindex_typesense(settings, store) -> int | None:
    """Push the freshly-grown catalog into Typesense so newly harvested/enriched
    newsletters are searchable immediately, not only after the next service
    restart. No-op (returns None) when Typesense isn't configured — the service's
    startup reindex covers that path — and the catalog is rebuilt from the store
    here so it reflects this run's harvest + enrichment."""
    from ..typesense_index import TypesenseCatalogIndex, build_client

    client = build_client(settings)
    if client is None:
        return None
    catalog = load_seed_catalog()
    catalog.newsletters.extend(store.load_all())
    index = TypesenseCatalogIndex(
        catalog,
        client,
        settings.typesense_collection,
        embed_dimensions=settings.typesense_embed_dimensions,
    )
    return index.reindex()


def main() -> int:
    settings = get_settings()
    if not settings.database_url:
        log.error("DATABASE_URL required for the crawl job")
        return 1
    r2 = {
        "account_id": settings.r2_account_id,
        "access_key": settings.r2_access_key_id,
        "secret": settings.r2_secret_access_key,
        "bucket": settings.r2_bucket,
    }
    if not all(r2.values()):
        log.error("R2 credentials required for the crawl job")
        return 1

    import psycopg

    with psycopg.connect(settings.database_url, autocommit=True) as conn:
        store = PostgresDiscoveredStore(conn)
        # Seed + previously-discovered, so re-discoveries are no-ops.
        catalog = load_seed_catalog()
        catalog.newsletters.extend(store.load_all())

        loader = build_issue_loader(settings.database_url, r2)
        _grown, result = run_crawl(catalog, loader)

        added = store.upsert_many(result.discovered)

        # Harvest breadth from platform listing pages + per-topic platform search
        # (the long-tail engine), beyond the citation graph, then persist as
        # ordinary discovered rows so the same enrichment pass fills them in.
        # Per-topic search results are JS-rendered, so they need a headless
        # browser; when Chromium isn't available the render fetcher is None and we
        # fall back to plain HTTP (Ghost + embedded-data sources still work).
        render = build_render_fetcher()
        fetch = render or build_polite_fetcher()
        # Self-improving loop: harvest newsletters for the queries users actually
        # searched that returned (near-)nothing, so next time they get results.
        #
        # DEMAND-DRIVEN, unlike the three legs above it. `harvest_everything`, the
        # citation graph and `harvest_web_lists` fetch on a schedule and need no
        # input; this one runs only on what people searched for and did not find.
        # `0 discovery-queue targets` in the summary line is the correct result
        # when nobody searched for anything missing — do not "fix" it with a timer
        # or a curated topic list. See `analytics.pending_discovery`.
        # `DirectConnection` because this job owns the connection's lifetime and
        # wants a drop to fail the run, not be silently retried. The store takes
        # `run(fn)` only — the API hands it a `ResilientConnection`, and having
        # two connection shapes reach the same store is what hid the bug that
        # left this table empty since it was written.
        analytics = PostgresSearchAnalyticsStore(DirectConnection(conn))
        discovery_targets = analytics.pending_discovery(_DISCOVERY_BATCH)
        try:
            candidates = harvest_everything(fetch)
            queued = (
                harvest_topic_searches(fetch, topics=discovery_targets)
                if discovery_targets else []
            )
        finally:
            if render is not None:
                render.close()
        harvested = store.upsert_many(
            [DiscoveredNewsletter(c.domain, c.provider, 1) for c in candidates]
        )
        queued_new = store.upsert_many(
            [DiscoveredNewsletter(c.domain, c.provider, 1) for c in queued]
        )
        # Mark the targets handled (we tried) and start their backoff clock.
        # `harvest_topic_searches` returns a flat candidate list, so per-topic
        # yield is not attributable — instead a target re-opens only when someone
        # searches it again, it still comes back empty, and the backoff has
        # elapsed. Demand is the trigger, never a timer.
        if discovery_targets:
            analytics.mark_discovered(discovery_targets)
        # Retention. The queue holds query strings visitors typed and no
        # identifiers; 90 days keeps it a working queue rather than an archive.
        # Here because this job already runs daily against the same table.
        pruned = analytics.prune()
        if pruned:
            log.info("pruned %d search queries past retention", pruned)

        # Crawl the wider web: curated newsletter lists link directly to newsletters
        # on their OWN domains (orgs / influencers), which platform-suffix harvesting
        # never sees. Plain HTTP is enough (raw markdown + each candidate's homepage,
        # fingerprinted server-side). Persisted like any other discovery.
        web_candidates = harvest_web_lists(_build_web_fetcher(), pause_s=0.3)
        web_new = store.upsert_many(
            [DiscoveredNewsletter(c.domain, c.provider, 1) for c in web_candidates]
        )

        # Enrich a bounded batch of not-yet-enriched newsletters with real
        # name/description/category so they're findable by topic, not just domain.
        enriched = 0
        pending = store.domains_needing_enrichment(ENRICH_BATCH)
        if pending:
            metas = enrich_domains(pending, _build_page_fetcher())
            enriched = store.upsert_enrichment(metas)

        # Make this run's growth searchable now (when Typesense is configured).
        # Best-effort: a Typesense hiccup logs but never fails the crawl.
        try:
            reindexed = _reindex_typesense(settings, store)
        except Exception:
            log.exception("typesense reindex after crawl failed; last index still serves")
            reindexed = None

        log.info(
            "crawl done: %d citation edges, %d cited (%d new), "
            "%d harvested candidates (%d new), %d web-list candidates (%d new), "
            "%d discovery-queue targets (%d new), %d enriched, typesense_reindexed=%s",
            len(result.citation_edges),
            len(result.discovered),
            added,
            len(candidates),
            harvested,
            len(web_candidates),
            web_new,
            len(discovery_targets),
            queued_new,
            enriched,
            reindexed,
        )
    return 0


if __name__ == "__main__":
    sys.exit(main())
