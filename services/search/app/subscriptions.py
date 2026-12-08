"""Subscription memory — "it knows what you're subscribed to".

The search service owns its own `search_catalog_subscription` table rather than
writing to the Node app's Prisma-managed `subscriptions`/`newsletter_senders`
tables. That keeps cross-domain writes safe (no duplicate-sender hazard, no
reliance on Prisma's app-side cuid/timestamp defaults) while still giving the
discovery surface real memory: subscribe → remembered → shown as subscribed →
one-click unsubscribe toggles it.

Wiring these catalog subscriptions through to real inbox Subscription rows (so a
discovered subscribe also appears in the inbox / cost views) is a reconciliation
follow-on — see the loose-ends doc.

The store is an interface so endpoint logic is unit-tested with the in-memory
impl; production uses Postgres.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Protocol

from .pg import ResilientConnection
from .web_search import clean_name


@dataclass(frozen=True)
class SubscribedEntry:
    """A remembered subscription. `source` is "catalog" for a curated newsletter
    (enriched from the catalog) or "web" for one found by the live search — its
    name/signup_url are stored here since it isn't in the catalog. `price_cents`/
    `period` are set when the user subscribed to a paid plan (the cost tracker)."""

    newsletter_id: str
    source: str = "catalog"
    name: str | None = None
    signup_url: str | None = None
    price_cents: int | None = None
    period: str | None = None


class SubscriptionStore(Protocol):
    def subscribed_ids(self, user_id: str) -> set[str]: ...
    def subscribed_entries(self, user_id: str) -> list[SubscribedEntry]: ...
    def subscribe(
        self,
        user_id: str,
        newsletter_id: str,
        *,
        source: str = "catalog",
        name: str | None = None,
        signup_url: str | None = None,
        price_cents: int | None = None,
        period: str | None = None,
    ) -> None: ...
    def unsubscribe(self, user_id: str, newsletter_id: str) -> None: ...


class InMemorySubscriptionStore:
    """Used by tests and as a safe fallback when no database is configured."""

    def __init__(self) -> None:
        # user_id -> newsletter_id -> entry (only currently-subscribed ones).
        self._by_user: dict[str, dict[str, SubscribedEntry]] = {}

    def subscribed_ids(self, user_id: str) -> set[str]:
        return set(self._by_user.get(user_id, {}).keys())

    def subscribed_entries(self, user_id: str) -> list[SubscribedEntry]:
        return list(self._by_user.get(user_id, {}).values())

    def subscribe(
        self,
        user_id: str,
        newsletter_id: str,
        *,
        source: str = "catalog",
        name: str | None = None,
        signup_url: str | None = None,
        price_cents: int | None = None,
        period: str | None = None,
    ) -> None:
        self._by_user.setdefault(user_id, {})[newsletter_id] = SubscribedEntry(
            newsletter_id=newsletter_id,
            source=source,
            name=name,
            signup_url=signup_url,
            price_cents=price_cents,
            period=period,
        )

    def unsubscribe(self, user_id: str, newsletter_id: str) -> None:
        self._by_user.get(user_id, {}).pop(newsletter_id, None)


# DDL for the service-owned table. `search_` prefix keeps it clear of Prisma's
# migration namespace in the shared database. Idempotent so startup can run it.
_SCHEMA_DDL = """
CREATE TABLE IF NOT EXISTS search_catalog_subscription (
    user_id        TEXT NOT NULL,
    newsletter_id  TEXT NOT NULL,
    status         TEXT NOT NULL DEFAULT 'subscribed',
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, newsletter_id)
);
-- Web newsletters (found by the live search, not in the catalog) are first-class
-- subscriptions too; their display metadata rides on the row. Added idempotently
-- so existing dev/prod tables pick the columns up without a migration.
ALTER TABLE search_catalog_subscription ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'catalog';
ALTER TABLE search_catalog_subscription ADD COLUMN IF NOT EXISTS name TEXT;
ALTER TABLE search_catalog_subscription ADD COLUMN IF NOT EXISTS signup_url TEXT;
-- Paid-plan price the user picked in the portal (the cost tracker).
ALTER TABLE search_catalog_subscription ADD COLUMN IF NOT EXISTS price_cents INTEGER;
ALTER TABLE search_catalog_subscription ADD COLUMN IF NOT EXISTS period TEXT;
"""


class PostgresSubscriptionStore:
    """Postgres-backed store. `conn` is a `ResilientConnection` (autocommit) that
    reconnects if the underlying connection drops, so the long-lived service never
    wedges on a stale connection."""

    def __init__(self, conn: ResilientConnection) -> None:
        self._conn = conn
        self._conn.run(lambda cur: cur.execute(_SCHEMA_DDL))
        self._backfill_web_names()

    def _backfill_web_names(self) -> None:
        """One-time cleanup that stays on: rewrite any stored web-result name the
        current `clean_name` would render differently (rows written before the
        sanitizer handled edge separators, e.g. "| Waterloo … Institute").
        Idempotent — clean rows are left untouched, so startup cost is one
        SELECT over a small table."""

        def _run(cur) -> None:
            cur.execute(
                "SELECT user_id, newsletter_id, name FROM search_catalog_subscription "
                "WHERE source = 'web' AND name IS NOT NULL"
            )
            for user_id, newsletter_id, name in cur.fetchall():
                cleaned = clean_name(name, newsletter_id)
                if cleaned != name:
                    cur.execute(
                        "UPDATE search_catalog_subscription "
                        "SET name = %s, updated_at = now() "
                        "WHERE user_id = %s AND newsletter_id = %s",
                        (cleaned, user_id, newsletter_id),
                    )

        self._conn.run(_run)

    def subscribed_ids(self, user_id: str) -> set[str]:
        def _run(cur) -> set[str]:
            cur.execute(
                "SELECT newsletter_id FROM search_catalog_subscription "
                "WHERE user_id = %s AND status = 'subscribed'",
                (user_id,),
            )
            return {row[0] for row in cur.fetchall()}

        return self._conn.run(_run)

    def subscribed_entries(self, user_id: str) -> list[SubscribedEntry]:
        def _run(cur) -> list[SubscribedEntry]:
            cur.execute(
                "SELECT newsletter_id, source, name, signup_url, price_cents, period "
                "FROM search_catalog_subscription "
                "WHERE user_id = %s AND status = 'subscribed'",
                (user_id,),
            )
            return [
                SubscribedEntry(
                    newsletter_id=r[0],
                    source=r[1] or "catalog",
                    name=r[2],
                    signup_url=r[3],
                    price_cents=r[4],
                    period=r[5],
                )
                for r in cur.fetchall()
            ]

        return self._conn.run(_run)

    def subscribe(
        self,
        user_id: str,
        newsletter_id: str,
        *,
        source: str = "catalog",
        name: str | None = None,
        signup_url: str | None = None,
        price_cents: int | None = None,
        period: str | None = None,
    ) -> None:
        self._conn.run(
            lambda cur: cur.execute(
                "INSERT INTO search_catalog_subscription "
                "  (user_id, newsletter_id, status, source, name, signup_url, price_cents, period) "
                "VALUES (%s, %s, 'subscribed', %s, %s, %s, %s, %s) "
                "ON CONFLICT (user_id, newsletter_id) DO UPDATE SET "
                "  status = 'subscribed', source = EXCLUDED.source, "
                "  name = COALESCE(EXCLUDED.name, search_catalog_subscription.name), "
                "  signup_url = COALESCE(EXCLUDED.signup_url, search_catalog_subscription.signup_url), "
                "  price_cents = COALESCE(EXCLUDED.price_cents, search_catalog_subscription.price_cents), "
                "  period = COALESCE(EXCLUDED.period, search_catalog_subscription.period), "
                "  updated_at = now()",
                (user_id, newsletter_id, source, name, signup_url, price_cents, period),
            )
        )

    def unsubscribe(self, user_id: str, newsletter_id: str) -> None:
        self._conn.run(
            lambda cur: cur.execute(
                "INSERT INTO search_catalog_subscription (user_id, newsletter_id, status) "
                "VALUES (%s, %s, 'unsubscribed') "
                "ON CONFLICT (user_id, newsletter_id) "
                "DO UPDATE SET status = 'unsubscribed', updated_at = now()",
                (user_id, newsletter_id),
            )
        )
