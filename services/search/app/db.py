"""Subscription store provider.

Uses Postgres when DATABASE_URL is set, otherwise an in-memory store so the
service still boots and search works in environments without a database
(local quick-start, CI unit tests). The store is created once and reused.
"""

from __future__ import annotations

from .alerts import AlertStore, InMemoryAlertStore, PostgresAlertStore
from .analytics import (
    InMemorySearchAnalyticsStore,
    PostgresSearchAnalyticsStore,
    SearchAnalyticsStore,
)
from .lexicon import InMemoryLexiconStore, LexiconStore, PostgresLexiconStore
from .config import get_settings
from .entity_store import EntityStore, InMemoryEntityStore, PostgresEntityStore
from .pg import ResilientConnection
from .subscriptions import (
    InMemorySubscriptionStore,
    PostgresSubscriptionStore,
    SubscriptionStore,
)
from .typesense_index import build_client
from .web_search import (
    NullWebSearchProvider,
    TypesenseWebSearchProvider,
    WebSearchProvider,
)

_store: SubscriptionStore | None = None
_alert_store: AlertStore | None = None
_web_provider: WebSearchProvider | None = None
_entity_store: EntityStore | None = None
_analytics_store: SearchAnalyticsStore | None = None
_lexicon_store: LexiconStore | None = None


def _resilient_connection(database_url: str) -> ResilientConnection:
    """A self-healing connection for the long-lived store globals: it reopens if
    the underlying Postgres connection drops, so the service never wedges on a
    stale connection (the cause of the /discover & /subscriptions 500s)."""
    import psycopg

    return ResilientConnection(lambda: psycopg.connect(database_url, autocommit=True))


def get_subscription_store() -> SubscriptionStore:
    global _store
    if _store is not None:
        return _store

    settings = get_settings()
    if settings.database_url:
        _store = PostgresSubscriptionStore(_resilient_connection(settings.database_url))
    else:
        _store = InMemorySubscriptionStore()
    return _store


def set_subscription_store(store: SubscriptionStore) -> None:
    """Test seam — inject a store (e.g. in-memory) for dependency override."""
    global _store
    _store = store


def get_entity_store() -> EntityStore:
    """Persistence for the entity graph — Postgres when configured, else in-memory
    (so discovered entities simply don't survive a restart without a DB)."""
    global _entity_store
    if _entity_store is not None:
        return _entity_store

    settings = get_settings()
    if settings.database_url:
        _entity_store = PostgresEntityStore(_resilient_connection(settings.database_url))
    else:
        _entity_store = InMemoryEntityStore()
    return _entity_store


def set_entity_store(store: EntityStore) -> None:
    """Test seam — inject an entity store for dependency override."""
    global _entity_store
    _entity_store = store


def get_analytics_store() -> SearchAnalyticsStore:
    """Search analytics + discovery queue — Postgres when configured, else in-memory
    (stats simply don't survive a restart without a DB)."""
    global _analytics_store
    if _analytics_store is not None:
        return _analytics_store

    settings = get_settings()
    if settings.database_url:
        _analytics_store = PostgresSearchAnalyticsStore(_resilient_connection(settings.database_url))
    else:
        _analytics_store = InMemorySearchAnalyticsStore()
    return _analytics_store


def set_analytics_store(store: SearchAnalyticsStore) -> None:
    """Test seam — inject an analytics store for dependency override."""
    global _analytics_store
    _analytics_store = store


def get_lexicon_store() -> LexiconStore:
    """Learned query-lexicon entries — Postgres when configured, else in-memory.

    The in-memory fallback is not a degraded persistence layer, it is *no*
    persistence: dev and CI keep whatever the process learned and lose it on exit,
    which is correct for them and is why nothing here fails without a DB.
    """
    global _lexicon_store
    if _lexicon_store is not None:
        return _lexicon_store

    settings = get_settings()
    if settings.database_url:
        _lexicon_store = PostgresLexiconStore(_resilient_connection(settings.database_url))
    else:
        _lexicon_store = InMemoryLexiconStore()
    return _lexicon_store


def set_lexicon_store(store: LexiconStore) -> None:
    """Test seam — inject a lexicon store for dependency override."""
    global _lexicon_store
    _lexicon_store = store


def get_alert_store() -> AlertStore:
    global _alert_store
    if _alert_store is not None:
        return _alert_store

    settings = get_settings()
    if settings.database_url:
        _alert_store = PostgresAlertStore(_resilient_connection(settings.database_url))
    else:
        _alert_store = InMemoryAlertStore()
    return _alert_store


def set_alert_store(store: AlertStore) -> None:
    """Test seam — inject a store (e.g. in-memory) for dependency override."""
    global _alert_store
    _alert_store = store


def get_web_search_provider() -> WebSearchProvider:
    global _web_provider
    if _web_provider is not None:
        return _web_provider

    settings = get_settings()
    # Newsletter "web" search is the internal Typesense search over the
    # `newsletter_issues` index. Open-web discovery lives in the crawler-grown
    # catalog (`/discover`) — there is no live third-party web search. When
    # Typesense isn't configured, `/search/web` reports configured=false and the
    # catalog still answers `/discover`.
    client = build_client(settings)
    _web_provider = (
        TypesenseWebSearchProvider(client, settings.typesense_issues_collection)
        if client is not None
        else NullWebSearchProvider()
    )
    return _web_provider


def set_web_search_provider(provider: WebSearchProvider) -> None:
    """Test seam — inject a provider for dependency override."""
    global _web_provider
    _web_provider = provider


def get_user_inbound_address(user_id: str) -> str | None:
    """Read the user's hidden inbound address (used as the subscribe email for
    live provider signups).

    Lives on the Prisma-managed `accounts` / `account_addresses` tables, not on
    `users` — the address was promoted to a first-class entity that can rotate,
    so the current one is the primary row rather than a column on the user.
    Returns None when no DB is configured, the account is not ACTIVE, or it has
    no address. Read-only."""
    settings = get_settings()
    if not settings.database_url:
        return None
    import psycopg

    with psycopg.connect(settings.database_url, autocommit=True) as conn:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT aa.address FROM account_addresses aa "
                "JOIN accounts a ON a.id = aa.account_id "
                "WHERE a.user_id = %s AND aa.is_primary "
                "AND a.status = 'ACTIVE' AND a.deleted_at IS NULL",
                (user_id,),
            )
            row = cur.fetchone()
    return row[0] if row else None


def get_user_subscribed_sender_ids(user_id: str) -> list[str]:
    """The NewsletterSender ids the user is subscribed to — used to scope
    `/search/web?scope=mine` to their own newsletters. Reads the Prisma-managed
    `subscriptions` table read-only; empty when no DB is configured."""
    settings = get_settings()
    if not settings.database_url:
        return []
    import psycopg

    with psycopg.connect(settings.database_url, autocommit=True) as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT sender_id FROM subscriptions WHERE user_id = %s", (user_id,))
            return [row[0] for row in cur.fetchall()]
