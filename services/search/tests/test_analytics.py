"""Search analytics + self-improving discovery queue: store logic (in-memory),
the Postgres store's SQL against a fake connection, and the endpoints."""

import time

import jwt
from fastapi.testclient import TestClient

from app.analytics import (
    DISCOVERY_THRESHOLD,
    MIN_DISTINCT_DAYS_TO_PROMOTE,
    MIN_SEARCHES_TO_PROMOTE,
    InMemorySearchAnalyticsStore,
    PostgresSearchAnalyticsStore,
)
from app.config import get_settings
from app.db import set_analytics_store
from app.main import app

settings = get_settings()


def promote(store, query: str, result_count: int = 0) -> None:
    """Record `query` enough times, across enough days, to clear the promotion gate.

    A single (near-)empty search is deliberately NOT a discovery target — the
    public endpoint is unauthenticated, so one sighting must never become crawler
    work. Tests that care about the *queue* have to earn their way in; tests that
    care about a single recorded row still call `record_search` directly.
    """
    for day in range(MIN_DISTINCT_DAYS_TO_PROMOTE):
        for _ in range(MIN_SEARCHES_TO_PROMOTE):
            store.record_search(query, result_count, today=f"2026-01-{day + 1:02d}")
client = TestClient(app)


# --- in-memory store logic ---------------------------------------------------

def test_empty_query_is_queued_for_discovery():
    store = InMemorySearchAnalyticsStore()
    promote(store, "underwater basket weaving")
    assert store.pending_discovery(10) == ["underwater basket weaving"]


def test_query_with_results_is_not_queued():
    store = InMemorySearchAnalyticsStore()
    store.record_search("ai", DISCOVERY_THRESHOLD + 5)
    assert store.pending_discovery(10) == []


def test_pending_clears_once_the_query_returns_results():
    store = InMemorySearchAnalyticsStore()
    promote(store, "aviation")  # pending
    store.record_search("aviation", 12)  # now has results → cleared
    assert store.pending_discovery(10) == []


def test_pending_ordered_by_demand_and_mark_discovered_is_sticky():
    store = InMemorySearchAnalyticsStore()
    for _ in range(3):
        promote(store, "wanted")
    promote(store, "less wanted")
    assert store.pending_discovery(10) == ["wanted", "less wanted"]  # by search count
    assert store.mark_discovered(["wanted", "less wanted"]) == 2
    assert store.pending_discovery(10) == []
    # Once done, a repeat empty search does NOT re-queue it.
    promote(store, "wanted")
    assert store.pending_discovery(10) == []


def test_summary_reports_top_and_zero_result():
    store = InMemorySearchAnalyticsStore()
    # `promote` records MIN_SEARCHES x MIN_DAYS times, so the popular query has to
    # out-search it to stay top — the ranking is by count, not by recency.
    popular = MIN_SEARCHES_TO_PROMOTE * MIN_DISTINCT_DAYS_TO_PROMOTE + 1
    for _ in range(popular):
        store.record_search("ai", 50)
    promote(store, "obscure thing")
    s = store.summary()
    assert s["total_queries"] == 2
    assert s["top_queries"][0]["query"] == "ai" and s["top_queries"][0]["searches"] == popular
    assert "obscure thing" in s["zero_result_queries"]
    assert s["pending_discovery"] == 1


# --- Postgres store against a fake connection --------------------------------

class _FakeCursor:
    def __init__(self, fetchone_q, fetchall_q):
        self.executed = []
        self._one = list(fetchone_q)
        self._all = list(fetchall_q)

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def execute(self, sql, params=None):
        self.executed.append((sql, params))

    def fetchone(self):
        return self._one.pop(0) if self._one else (0,)

    def fetchall(self):
        return self._all.pop(0) if self._all else []

    @property
    def rowcount(self):
        return 1


class _FakeConn:
    """Shaped like the `run(fn)` connections production actually passes.

    Deliberately no `cursor()`. The previous double had `cursor()` and no
    `run()` — the inverse of `pg.ResilientConnection`, which is what
    `db.get_analytics_store` hands this store. Five call sites were verified
    green against a double that could not exist in production, while every one
    of them raised `AttributeError` there. See
    `followups/a-double-must-be-able-to-fail.md`.
    """

    def __init__(self, fetchone_q=(), fetchall_q=()):
        self._cursor = _FakeCursor(fetchone_q, fetchall_q)

    def run(self, fn):
        return fn(self._cursor)


def test_store_works_through_both_real_connection_shapes():
    """The regression. Drives the store through the *actual* connection classes
    production uses — not a hand-shaped double.

    Two shapes reach this store and both must work:

    - `ResilientConnection` from `db.get_analytics_store` (the API). Before the
      fix this raised `AttributeError: 'ResilientConnection' object has no
      attribute 'cursor'` in the constructor, so `record_search` never wrote a
      row. That is the hop feeding `pending_discovery`, which is the crawler's
      only topic-directed input — so the discovery queue was permanently empty
      and the crawler silently skipped the leg via `if discovery_targets else []`.
    - `DirectConnection` from `crawl/run.py`, which owns its own connection.

    Using the real classes means they cannot drift from this store again.
    """
    from app.pg import DirectConnection, ResilientConnection

    for label, make in (
        ("ResilientConnection", lambda c: ResilientConnection(lambda: _PsycopgLike(c))),
        ("DirectConnection", lambda c: DirectConnection(_PsycopgLike(c))),
    ):
        cursor = _FakeCursor((), ())
        store = PostgresSearchAnalyticsStore(make(cursor))  # DDL runs in the ctor
        assert any(
            "CREATE TABLE IF NOT EXISTS search_query" in s for s, _ in cursor.executed
        ), f"{label}: DDL never ran"

        store.record_search("aviation", 0)
        assert any(
            "INSERT INTO search_query" in s for s, _ in cursor.executed
        ), f"{label}: record_search never wrote"


class _PsycopgLike:
    """A bare psycopg-shaped connection — `cursor()` + `closed`. This is the
    layer at which a double is honest: it stands in for the driver, not for our
    own wrapper."""

    closed = False

    def __init__(self, cursor):
        self._cursor = cursor

    def cursor(self):
        return self._cursor


def test_postgres_store_records_with_upsert():
    conn = _FakeConn()
    store = PostgresSearchAnalyticsStore(conn)  # DDL in ctor
    assert any("CREATE TABLE IF NOT EXISTS search_query" in s for s, _ in conn._cursor.executed)
    store.record_search("aviation", 0)
    insert = next(s for s, _ in conn._cursor.executed if "INSERT INTO search_query" in s)
    assert "ON CONFLICT (query) DO UPDATE" in insert


def test_postgres_store_summary_parses():
    conn = _FakeConn(
        fetchone_q=[(2,), (1,)],  # total, then pending count
        fetchall_q=[[("ai", 5, 50)], [("obscure", 0)]],  # top rows, zero rows
    )
    s = PostgresSearchAnalyticsStore(conn).summary()
    assert s["total_queries"] == 2 and s["pending_discovery"] == 1
    assert s["top_queries"][0]["query"] == "ai"
    assert s["zero_result_queries"] == ["obscure"]


# --- endpoints ---------------------------------------------------------------

def _auth():
    token = jwt.encode({"userId": "u1", "iat": int(time.time())}, settings.jwt_secret, "HS256")
    client.cookies.set(settings.session_cookie_name, token)


def test_analytics_endpoint_requires_session():
    client.cookies.clear()
    set_analytics_store(InMemorySearchAnalyticsStore())
    assert client.get("/analytics/searches").status_code == 401


def test_search_is_recorded_but_one_sighting_is_not_a_discovery_target():
    """The endpoint records; the store decides whether it is crawler work.

    One search is a data point, not a coverage gap — so this asserts the row
    exists and the queue stays empty. Promotion is exercised at the store level,
    where the day boundary can be controlled; it cannot be driven over HTTP
    without faking the clock.
    """
    set_analytics_store(InMemorySearchAnalyticsStore())
    _auth()
    # A nonsense query returns nothing (live off in tests).
    client.get("/search", params={"q": "zzqq nonexistent topic"})
    body = client.get("/analytics/searches").json()
    assert body["total_queries"] >= 1, "the search was not recorded at all"
    assert body["pending_discovery"] == 0, "a single sighting must not become crawler work"


# --- re-open backoff: `done` is a widening state, not a terminal one ----------


def _search(store, query, results, day):
    store.record_search(query, results, today=day)


def test_done_target_does_not_reopen_inside_the_backoff_window():
    """The failure this prevents: a genuinely nonexistent topic re-crawled nightly
    forever. `done` holds until the backoff has elapsed."""
    store = InMemorySearchAnalyticsStore()
    promote(store, "underwater basket weaving")          # pending, days 01-02
    assert store.mark_discovered(["underwater basket weaving"]) == 1
    # first backoff is 2 days from the last sighting (02) -> earliest 04
    _search(store, "underwater basket weaving", 0, "2026-01-03")
    assert store.pending_discovery(10) == [], "re-opened before the window elapsed"


def test_done_target_reopens_once_the_window_elapses_and_it_is_still_empty():
    """The mirror failure this prevents: a topic that had nothing in 2026 staying
    invisible in 2027 after the web fills with newsletters about it."""
    store = InMemorySearchAnalyticsStore()
    promote(store, "underwater basket weaving")
    store.mark_discovered(["underwater basket weaving"])
    _search(store, "underwater basket weaving", 0, "2026-01-05")   # past the window
    assert store.pending_discovery(10) == ["underwater basket weaving"]


def test_done_target_with_results_never_reopens():
    """Demand is the trigger, but only for a query that is still unanswered. Once
    it returns results there is nothing to discover."""
    store = InMemorySearchAnalyticsStore()
    promote(store, "underwater basket weaving")
    store.mark_discovered(["underwater basket weaving"])
    _search(store, "underwater basket weaving", 50, "2026-06-01")  # long past the window
    assert store.pending_discovery(10) == []


def test_backoff_widens_with_each_attempt_and_is_capped():
    """2, 4, 8, 16 … then capped, so a permanently dead topic converges on roughly
    one crawl a month rather than one a night. Mirrors `logo_resolve.backoff_for`."""
    from app.analytics import MAX_DISCOVERY_BACKOFF_DAYS, discovery_backoff_days

    assert discovery_backoff_days(0) == 2
    assert discovery_backoff_days(1) == 4
    assert discovery_backoff_days(2) == 8
    assert discovery_backoff_days(3) == 16
    assert discovery_backoff_days(9) == MAX_DISCOVERY_BACKOFF_DAYS
    # monotonic and never beyond the cap
    prev = 0
    for attempts in range(0, 12):
        got = discovery_backoff_days(attempts)
        assert prev <= got <= MAX_DISCOVERY_BACKOFF_DAYS
        prev = got
