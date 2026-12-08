"""Discovery coverage gate — how well the catalog answers topic search on its own.

Probes the crawler-grown catalog with a fixed set of topic queries and reports
how many enriched newsletters each returns. Exits non-zero until every topic
clears the bar (`app.coverage.DEFAULT_MIN_HITS`), so it doubles as a CI/ops gate.

It was written to authorize retiring the live DuckDuckGo leg. DDG was removed in
#258 without the gate ever passing, so a red run now measures catalog breadth and
blocks nothing.

Run from the repo root with the service's env (TYPESENSE_* + DATABASE_URL):

    python services/search/scripts/coverage_report.py
"""

from __future__ import annotations

import sys
from pathlib import Path

# Allow `python services/search/scripts/coverage_report.py` from the repo root.
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.catalog import load_seed_catalog  # noqa: E402
from app.citations import apply_pagerank  # noqa: E402
from app.config import get_settings  # noqa: E402
from app.coverage import (  # noqa: E402
    DEFAULT_MIN_HITS,
    PROBE_QUERIES,
    coverage_report,
    failing_queries,
)
from app.search import NewsletterSearchIndex  # noqa: E402


def _build_catalog(settings):
    """Seed + crawler-discovered newsletters, PageRank-scored — what the service
    indexes at startup."""
    catalog = load_seed_catalog()
    if settings.database_url:
        import psycopg

        from app.crawl.store import PostgresDiscoveredStore

        with psycopg.connect(settings.database_url, autocommit=True) as conn:
            discovered = PostgresDiscoveredStore(conn).load_all()
        known = {n.domain for n in catalog.newsletters}
        catalog.newsletters.extend(n for n in discovered if n.domain not in known)
    return apply_pagerank(catalog)


def _build_index(catalog, settings):
    """Typesense when configured (matches prod ranking), else the in-memory BM25
    index — same fallback the service uses."""
    if settings.typesense_host:
        from app.typesense_index import TypesenseCatalogIndex, build_client

        client = build_client(settings)
        if client is not None:
            index = TypesenseCatalogIndex(
                catalog,
                client,
                settings.typesense_collection,
                embed_dimensions=settings.typesense_embed_dimensions,
            )
            index.reindex()
            return index
    return NewsletterSearchIndex(catalog)


def main() -> int:
    settings = get_settings()
    catalog = _build_catalog(settings)
    index = _build_index(catalog, settings)
    report = coverage_report(index)

    print(f"Discovery coverage — catalog {len(catalog)} newsletters, bar {DEFAULT_MIN_HITS}/topic:")
    for query in PROBE_QUERIES:
        hits = report[query]
        mark = "ok " if hits >= DEFAULT_MIN_HITS else "LOW"
        print(f"  [{mark}] {query:12s} {hits}")

    failing = failing_queries(report)
    if failing:
        print(
            f"\nGATE NOT MET — {len(failing)}/{len(report)} topics below "
            f"{DEFAULT_MIN_HITS}: {', '.join(failing)}"
        )
        print("Topic search is thin here — the crawler has not covered these yet.")
        return 1
    print("\nGATE MET — every probe topic is covered by the catalog.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
