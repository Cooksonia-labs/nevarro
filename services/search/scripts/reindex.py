"""(Re)build the Typesense catalog collection from the seed + crawled catalog.

The running service already reindexes at startup (idempotent upsert), so this is
for out-of-band rebuilds: a schema change (`--recreate`), a fresh Typesense with
an empty collection, or after the crawler has grown the catalog. Run from the
repo root with the same env the service uses (TYPESENSE_* + DATABASE_URL):

    python services/search/scripts/reindex.py            # upsert all newsletters
    python services/search/scripts/reindex.py --recreate # drop + rebuild (schema change)

Idempotent: documents are keyed by domain and upserted, so re-running is safe.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

# Allow `python services/search/scripts/reindex.py` from the repo root.
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.citations import apply_pagerank  # noqa: E402
from app.catalog import load_seed_catalog  # noqa: E402
from app.config import get_settings  # noqa: E402
from app.typesense_index import TypesenseCatalogIndex, build_client  # noqa: E402


def _build_catalog(settings):
    """Seed catalog + any crawler-discovered newsletters, PageRank-scored —
    matching what the service indexes at startup."""
    catalog = load_seed_catalog()
    if settings.database_url:
        import psycopg

        from app.crawl.store import PostgresDiscoveredStore

        with psycopg.connect(settings.database_url, autocommit=True) as conn:
            discovered = PostgresDiscoveredStore(conn).load_all()
        known = {n.domain for n in catalog.newsletters}
        catalog.newsletters.extend(n for n in discovered if n.domain not in known)
    return apply_pagerank(catalog)


def main() -> int:
    parser = argparse.ArgumentParser(description="Reindex the Typesense newsletter catalog.")
    parser.add_argument(
        "--recreate",
        action="store_true",
        help="Drop and recreate the collection (use after a schema change).",
    )
    args = parser.parse_args()

    settings = get_settings()
    if not settings.typesense_host:
        print("TYPESENSE_HOST is not set — nothing to reindex.", file=sys.stderr)
        return 1

    catalog = _build_catalog(settings)
    index = TypesenseCatalogIndex(
        catalog,
        build_client(settings),
        settings.typesense_collection,
        embed_dimensions=settings.typesense_embed_dimensions,
    )
    count = index.reindex(recreate=args.recreate)
    print(f"Reindexed {count} newsletters into '{settings.typesense_collection}'.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
