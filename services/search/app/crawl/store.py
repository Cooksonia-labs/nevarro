"""Persistence for crawler-discovered newsletters.

The seed catalog is static; newsletters the crawler finds need to survive
restarts, so they live in `search_catalog_newsletter` (service-owned,
`search_`-prefixed, same shared Postgres). At startup the catalog = seed +
whatever's been discovered here.

Discovery records a domain + provider; a later **enrichment** pass fills in a
real name, description, and category (see `enrich.py`) so the row is findable by
topic. Rows without enrichment fall back to a placeholder label.

Like the subscription store, this is an interface so the merge/run logic is
unit-tested with an in-memory impl and prod uses Postgres.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

if TYPE_CHECKING:  # types only — runtime imports stay lazy
    import psycopg

from dataclasses import dataclass
from typing import Protocol

from ..catalog import Newsletter
from .enrich import EnrichedMeta
from .expander import DiscoveredNewsletter


@dataclass
class _Row:
    provider: str
    referrers: int = 1
    name: str | None = None
    description: str | None = None
    category: str | None = None
    author: str | None = None
    enriched: bool = False


def _to_newsletter(domain: str, row: _Row) -> Newsletter:
    """Build a catalog Newsletter, preferring enriched metadata and falling back
    to a placeholder label/description when the domain hasn't been enriched yet."""
    placeholder_label = domain.split(".")[0].replace("-", " ").title()
    return Newsletter(
        name=row.name or placeholder_label,
        domain=domain,
        signup_url=f"https://{domain}/",
        provider=row.provider,
        category=row.category or "uncategorized",
        description=row.description or f"Discovered newsletter on {row.provider}.",
        author=row.author or "",
        source="crawled",
    )


class DiscoveredStore(Protocol):
    def upsert_many(self, discovered: list[DiscoveredNewsletter]) -> int: ...
    def domains_needing_enrichment(self, limit: int) -> list[str]: ...
    def upsert_enrichment(self, items: dict[str, EnrichedMeta]) -> int: ...
    def load_all(self) -> list[Newsletter]: ...


class InMemoryDiscoveredStore:
    def __init__(self) -> None:
        self._rows: dict[str, _Row] = {}

    def upsert_many(self, discovered: list[DiscoveredNewsletter]) -> int:
        added = 0
        for d in discovered:
            existing = self._rows.get(d.domain)
            if existing is None:
                self._rows[d.domain] = _Row(provider=d.provider, referrers=d.referrers)
                added += 1
            else:
                existing.provider = d.provider
                existing.referrers = max(existing.referrers, d.referrers)
        return added

    def domains_needing_enrichment(self, limit: int) -> list[str]:
        pending = [dom for dom, row in self._rows.items() if not row.enriched]
        pending.sort(key=lambda dom: self._rows[dom].referrers, reverse=True)
        return pending[:limit]

    def upsert_enrichment(self, items: dict[str, EnrichedMeta]) -> int:
        updated = 0
        for domain, meta in items.items():
            row = self._rows.get(domain)
            if row is None:
                continue
            row.name = meta.name
            row.description = meta.description
            row.category = meta.category
            row.author = meta.author
            row.enriched = True
            updated += 1
        return updated

    def load_all(self) -> list[Newsletter]:
        return [_to_newsletter(dom, row) for dom, row in sorted(self._rows.items())]


_SCHEMA_DDL = """
CREATE TABLE IF NOT EXISTS search_catalog_newsletter (
    domain      TEXT PRIMARY KEY,
    provider    TEXT NOT NULL,
    referrers   INTEGER NOT NULL DEFAULT 1,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Enrichment columns are additive so an existing table upgrades in place.
ALTER TABLE search_catalog_newsletter ADD COLUMN IF NOT EXISTS name TEXT;
ALTER TABLE search_catalog_newsletter ADD COLUMN IF NOT EXISTS description TEXT;
ALTER TABLE search_catalog_newsletter ADD COLUMN IF NOT EXISTS category TEXT;
ALTER TABLE search_catalog_newsletter ADD COLUMN IF NOT EXISTS author TEXT;
ALTER TABLE search_catalog_newsletter ADD COLUMN IF NOT EXISTS source TEXT;
ALTER TABLE search_catalog_newsletter ADD COLUMN IF NOT EXISTS enriched_at TIMESTAMPTZ;
"""


class PostgresDiscoveredStore:
    def __init__(self, conn: "psycopg.Connection") -> None:
        self._conn = conn
        with self._conn.cursor() as cur:
            cur.execute(_SCHEMA_DDL)

    def upsert_many(self, discovered: list[DiscoveredNewsletter]) -> int:
        added = 0
        with self._conn.cursor() as cur:
            for d in discovered:
                cur.execute(
                    "INSERT INTO search_catalog_newsletter (domain, provider, referrers) "
                    "VALUES (%s, %s, %s) "
                    "ON CONFLICT (domain) DO UPDATE SET "
                    "  provider = EXCLUDED.provider, "
                    "  referrers = GREATEST(search_catalog_newsletter.referrers, EXCLUDED.referrers), "
                    "  updated_at = now() "
                    "RETURNING (xmax = 0) AS inserted",
                    (d.domain, d.provider, d.referrers),
                )
                row = cur.fetchone()
                if row and row[0]:
                    added += 1
        return added

    def domains_needing_enrichment(self, limit: int) -> list[str]:
        with self._conn.cursor() as cur:
            cur.execute(
                "SELECT domain FROM search_catalog_newsletter "
                "WHERE enriched_at IS NULL ORDER BY referrers DESC, domain LIMIT %s",
                (limit,),
            )
            return [r[0] for r in cur.fetchall()]

    def upsert_enrichment(self, items: dict[str, EnrichedMeta]) -> int:
        updated = 0
        with self._conn.cursor() as cur:
            for domain, meta in items.items():
                cur.execute(
                    "UPDATE search_catalog_newsletter SET "
                    "  name = %s, description = %s, category = %s, author = %s, "
                    "  enriched_at = now(), updated_at = now() "
                    "WHERE domain = %s",
                    (meta.name, meta.description, meta.category, meta.author, domain),
                )
                updated += cur.rowcount
        return updated

    def load_all(self) -> list[Newsletter]:
        with self._conn.cursor() as cur:
            cur.execute(
                "SELECT domain, provider, referrers, name, description, category, author "
                "FROM search_catalog_newsletter ORDER BY domain"
            )
            rows = cur.fetchall()
        return [
            _to_newsletter(
                domain,
                _Row(
                    provider=provider,
                    referrers=referrers,
                    name=name,
                    description=description,
                    category=category,
                    author=author,
                    enriched=name is not None,
                ),
            )
            for domain, provider, referrers, name, description, category, author in rows
        ]
