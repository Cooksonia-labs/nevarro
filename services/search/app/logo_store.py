"""Publisher-supplied newsletter logos, shared with the Node API.

The API's `GET /logo` proxy resolves a newsletter's mark from public favicon
services (Google s2, DuckDuckGo ip3). Those are caches of a site's *favicon*, so
they have nothing at all for a large share of newsletters — most Substack-hosted
titles among them — and the client falls back to an initials chip.

Substack's search API hands us `publication.logo_url`, a 600px publisher-supplied
mark, and the seed catalog can carry one per entry. This module is where those
land so the API can find them: a tiny `domain -> logo_url` table in the shared
Postgres, read by `apps/api/src/routes/logo.ts`.

Deliberately **not** part of `search_catalog_newsletter`: that table is the
crawler's own catalog and every row in it becomes a discovered newsletter at
startup. Writing a seed domain there would resurface it as a second, placeholder
copy of a newsletter we already have.

Best-effort throughout — a logo we failed to record is a chip that falls back to
initials, never a failed search.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

if TYPE_CHECKING:  # types only — runtime imports stay lazy
    import psycopg

import logging
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Protocol

from .bounded import BoundedSet

log = logging.getLogger("nevarro.search.logos")

_SCHEMA_DDL = """
CREATE TABLE IF NOT EXISTS search_newsletter_logo (
    domain      TEXT PRIMARY KEY,
    logo_url    TEXT NOT NULL,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Sweep bookkeeping, additive so an existing table upgrades in place.
-- `logo_url` becomes nullable so a row can say "we looked and found nothing",
-- which is what lets the sweep back off instead of retrying forever.
ALTER TABLE search_newsletter_logo ALTER COLUMN logo_url DROP NOT NULL;
ALTER TABLE search_newsletter_logo ADD COLUMN IF NOT EXISTS checked_at TIMESTAMPTZ;
ALTER TABLE search_newsletter_logo ADD COLUMN IF NOT EXISTS attempts INTEGER NOT NULL DEFAULT 0;
-- Why the last attempt found nothing, and which resolver said so. Both exist
-- because production ran this sweep for eight days reporting `failed: 39,
-- resolved: 2` — a bare counter that cannot say whether the publisher has no
-- icon, refused the request, or timed out, and a backoff that parks each of
-- those for up to 30 days regardless. `resolver_version` is what lets a fix to
-- the resolver re-open the domains the old one gave up on; see
-- `logo_resolve.RESOLVER_VERSION`.
ALTER TABLE search_newsletter_logo ADD COLUMN IF NOT EXISTS last_reason TEXT;
ALTER TABLE search_newsletter_logo
    ADD COLUMN IF NOT EXISTS resolver_version INTEGER NOT NULL DEFAULT 0;
"""


@dataclass(frozen=True)
class LogoRow:
    """What the sweep knows about one domain.

    `logo_url is None` with a `checked_at` means *tried and found nothing* — very
    different from no row at all, which means never tried. Telling those apart is
    the whole point of the attempt columns.
    """

    domain: str
    logo_url: str | None = None
    checked_at: datetime | None = None
    attempts: int = 0
    #: Why the last attempt found nothing (`None` on a hit). A named reason, not
    #: free text — see `logo_resolve.FailureReason`.
    last_reason: str | None = None
    #: Which `logo_resolve.RESOLVER_VERSION` produced this verdict. A row written
    #: by an older resolver is due again regardless of its backoff, because the
    #: reason it failed may no longer exist.
    resolver_version: int = 0


class LogoStore(Protocol):
    def upsert_many(self, logos: dict[str, str]) -> int: ...
    def load_state(self) -> dict[str, LogoRow]: ...
    def record_result(
        self,
        domain: str,
        logo_url: str | None,
        *,
        now=None,
        reason: str | None = None,
        resolver_version: int = 0,
    ) -> None: ...


class InMemoryLogoStore:
    def __init__(self) -> None:
        self.logos: dict[str, str] = {}
        self.rows: dict[str, LogoRow] = {}

    def upsert_many(self, logos: dict[str, str]) -> int:
        written = 0
        for domain, url in logos.items():
            if not domain or not url:
                continue
            if self.logos.get(domain) != url:
                self.logos[domain] = url
                self.rows[domain] = LogoRow(domain=domain, logo_url=url, attempts=0)
                written += 1
        return written

    def load_state(self) -> dict[str, LogoRow]:
        return dict(self.rows)

    def record_result(
        self,
        domain: str,
        logo_url: str | None,
        *,
        now=None,
        reason: str | None = None,
        resolver_version: int = 0,
    ) -> None:
        previous = self.rows.get(domain)
        attempts = 0 if logo_url else (previous.attempts + 1 if previous else 1)
        self.rows[domain] = LogoRow(
            domain=domain,
            logo_url=logo_url,
            checked_at=now or datetime.now(timezone.utc),
            attempts=attempts,
            last_reason=None if logo_url else reason,
            resolver_version=resolver_version,
        )
        if logo_url:
            self.logos[domain] = logo_url
        else:
            self.logos.pop(domain, None)


class PostgresLogoStore:
    def __init__(self, conn: "psycopg.Connection") -> None:
        self._conn = conn
        with self._conn.cursor() as cur:
            cur.execute(_SCHEMA_DDL)

    def upsert_many(self, logos: dict[str, str]) -> int:
        written = 0
        with self._conn.cursor() as cur:
            for domain, url in logos.items():
                if not domain or not url:
                    continue
                cur.execute(
                    "INSERT INTO search_newsletter_logo (domain, logo_url, checked_at) "
                    "VALUES (%s, %s, now()) "
                    "ON CONFLICT (domain) DO UPDATE SET "
                    "  logo_url = EXCLUDED.logo_url, checked_at = now(), attempts = 0, "
                    "  updated_at = now() "
                    "WHERE search_newsletter_logo.logo_url IS DISTINCT FROM EXCLUDED.logo_url",
                    (domain, url),
                )
                written += cur.rowcount
        return written

    def load_state(self) -> dict[str, LogoRow]:
        with self._conn.cursor() as cur:
            cur.execute(
                "SELECT domain, logo_url, checked_at, attempts, last_reason, resolver_version "
                "FROM search_newsletter_logo"
            )
            return {
                domain: LogoRow(
                    domain=domain,
                    logo_url=logo_url,
                    checked_at=checked_at,
                    attempts=attempts,
                    last_reason=last_reason,
                    resolver_version=resolver_version,
                )
                for domain, logo_url, checked_at, attempts, last_reason, resolver_version in (
                    cur.fetchall()
                )
            }

    def record_result(
        self,
        domain: str,
        logo_url: str | None,
        *,
        now=None,
        reason: str | None = None,
        resolver_version: int = 0,
    ) -> None:
        """One sweep verdict. A hit resets `attempts`; a miss increments it, which
        is what the backoff reads.

        `now` is passed in rather than read from the database so every row a sweep
        touches carries the same timestamp — and so the policy stays testable
        against a fixed clock.

        `reason` is stored only on a miss: on a hit it would be stale the moment
        it was written, and a non-null reason beside a logo reads as "this logo is
        broken" to anything scanning the table.
        """
        stamp = now or datetime.now(timezone.utc)
        with self._conn.cursor() as cur:
            cur.execute(
                "INSERT INTO search_newsletter_logo "
                "  (domain, logo_url, checked_at, attempts, last_reason, resolver_version) "
                "VALUES (%s, %s, %s, CASE WHEN %s::text IS NULL THEN 1 ELSE 0 END, %s, %s) "
                "ON CONFLICT (domain) DO UPDATE SET "
                "  logo_url = EXCLUDED.logo_url, checked_at = EXCLUDED.checked_at, "
                "  updated_at = now(), "
                "  last_reason = EXCLUDED.last_reason, "
                "  resolver_version = EXCLUDED.resolver_version, "
                "  attempts = CASE WHEN EXCLUDED.logo_url IS NULL "
                "                  THEN search_newsletter_logo.attempts + 1 ELSE 0 END",
                (
                    domain,
                    logo_url,
                    stamp,
                    logo_url,
                    None if logo_url else reason,
                    resolver_version,
                ),
            )


def logos_from(newsletters) -> dict[str, str]:
    """`{domain: logo_url}` for every newsletter that carries one."""
    return {n.domain: n.logo_url for n in newsletters if getattr(n, "logo_url", "")}


# Domains already written by this process. The live leg runs on every search, so
# without this a popular query would re-issue the same upserts all day.
#
# Bounded, because the live leg pulls from Substack's open catalog: the domain
# space is whatever anyone ever searches for, so a plain `set()` grew for the
# life of the process with nothing to ever remove an entry. The cap costs
# nothing in correctness — a miss re-issues one idempotent upsert, which is what
# this avoids as an optimisation, not something it guarantees.
_RECORDED_MAX = 20_000
_recorded = BoundedSet(_RECORDED_MAX)


def record_logos(database_url: str | None, newsletters) -> None:
    """Persist any publisher logos these newsletters carry. Never raises."""
    logos = {d: u for d, u in logos_from(newsletters).items() if d not in _recorded}
    if not logos or not database_url:
        return
    try:
        import psycopg

        with psycopg.connect(database_url, autocommit=True) as conn:
            PostgresLogoStore(conn).upsert_many(logos)
        _recorded.update(logos)
    except Exception:  # a missing logo is a fallback chip, never a failed search
        log.warning("could not record publisher logos", exc_info=True)
