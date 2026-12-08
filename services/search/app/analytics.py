"""Search analytics + the self-improving discovery queue.

Every `/search` is recorded, aggregated per normalized query: how often it's
searched and how many results it last returned. A query that comes back (near-)
empty is flagged for **discovery** — the crawler reads the queue, harvests
newsletters for those terms, and marks them done, so the next person who searches
it gets results. This is the loop that lets the catalog learn what it's missing.

One row per normalized query (`search_query`); no per-user / per-search log, so it
stays bounded and carries no personal data. Interface + in-memory impl for tests /
no-DB; Postgres for production.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

if TYPE_CHECKING:  # types only — runtime imports stay lazy
    from .pg import Runner

from dataclasses import dataclass
from typing import Protocol

from .bounded import BoundedDict

# A query returning this few results (or fewer) is treated as a discovery target.
DISCOVERY_THRESHOLD = 3

# --- promotion gate -----------------------------------------------------------
#
# A (near-)empty query is a *candidate*; it only becomes a discovery target once
# it repeats. This matters because `/discover/public` is unauthenticated, so
# without a gate anyone could steer what the crawler goes looking for by typing
# into the landing page.
#
# **Distinctness is counted in days, not sessions.** Counting sessions needs a
# session identifier, and that is data about the requester — which this table
# deliberately does not hold (see the module docstring). Days are the closest
# proxy that stores nothing about anyone: a burst from one person, one script or
# one referral spike lands on a single day no matter how large it is.
#
# Both thresholds have to be met:
#   MIN_SEARCHES filters the one-off typo.
#   MIN_DISTINCT_DAYS filters the burst, at a cost of at most ~24h of latency on
#   a crawler that runs daily anyway.
#
# "Fifty people in one day" is genuinely interesting signal and this rule will
# not promote it until tomorrow. That is the deliberate trade: fifty people and
# one determined person are indistinguishable without identity, and we would
# rather be a day late than crawl whatever someone decided to type.
# How long a query string is kept after it was last searched. The table holds no
# identifiers, but a query string is free text a visitor typed, so it is not kept
# forever "just in case". 90 days is long enough for the crawler to act on a
# seasonal gap and short enough that the table is a working queue, not an archive.
QUERY_RETENTION_DAYS = 90

# --- re-open backoff ----------------------------------------------------------
#
# A promoted target is marked `done` once the crawler has been round, whether or
# not it found anything — `harvest_topic_searches` returns a flat candidate list,
# so per-topic yield is not attributable without restructuring it.
#
# `done` used to be absolutely terminal. That avoided the re-crawl-forever shape,
# but produced its mirror: a topic with nothing in 2026 stays invisible in 2027
# even after the web fills with newsletters about it — permanent blindness in the
# one system whose job is to learn what the catalog is missing.
#
# Same fix as `logo_resolve.backoff_for`, for the same reason: not a terminal
# state, an exponentially widening one. A `done` target re-opens only when
# somebody searches it again AND it still comes back empty AND the backoff has
# elapsed. So the trigger is live demand, never a timer — a topic nobody searches
# again is never re-crawled at all, and a genuinely dead one costs at most one
# crawl per backoff window, converging on one a month.
MAX_DISCOVERY_BACKOFF_DAYS = 30


def discovery_backoff_days(attempts: int) -> int:
    """Days to wait before a `done` target may re-open. 2, 4, 8, 16, then capped.

    Mirrors `logo_resolve.backoff_for`. Kept as a function so both stores and the
    SQL agree on one curve rather than three copies of it.
    """
    if attempts <= 0:
        return 2
    return min(2 ** (attempts + 1), MAX_DISCOVERY_BACKOFF_DAYS)

MIN_SEARCHES_TO_PROMOTE = 5
MIN_DISTINCT_DAYS_TO_PROMOTE = 2

# Discovery lifecycle for a query.
STATUS_NONE = "none"
STATUS_PENDING = "pending"
STATUS_DONE = "done"


@dataclass(frozen=True)
class QueryStat:
    query: str
    searches: int
    last_result_count: int
    discovery_status: str
    #: Distinct calendar days (UTC) this query has been seen on — the burst
    #: filter half of the promotion gate. Not a timestamp log: one integer.
    distinct_days: int = 1
    #: UTC date of the last sighting, so the counter above can tell "again today"
    #: from "again tomorrow". A date, never a time.
    last_seen_day: str = ""
    #: How many times the crawler has been sent after this query.
    attempts: int = 0
    #: Earliest UTC date this may re-open. Empty until the crawler has been round.
    next_attempt_day: str = ""


def _utc_today() -> str:
    """Today's UTC date as YYYY-MM-DD. UTC explicitly so the day boundary does not
    move with the server's timezone."""
    from datetime import datetime, timezone

    return datetime.now(timezone.utc).strftime("%Y-%m-%d")


def _add_days(day: str, days: int) -> str:
    """`day` (YYYY-MM-DD) plus `days`, as YYYY-MM-DD. Dates only, never times."""
    from datetime import date, timedelta

    if not day:
        return ""
    y, m, d = (int(part) for part in day.split("-"))
    return (date(y, m, d) + timedelta(days=days)).strftime("%Y-%m-%d")


def normalize_query(query: str) -> str:
    return " ".join((query or "").lower().split())[:200]


def _next_status(
    prev_status: str,
    result_count: int,
    searches: int = 1,
    distinct_days: int = 1,
    retry_due: bool = False,
) -> str:
    """Discovery status after a search.

    Sticky once done; cleared once the query returns results again. A (near-)empty
    query only becomes `pending` once it has repeated enough to look like a real
    coverage gap rather than one person typing — see the promotion gate above.
    Below that bar it stays `none`: recorded and counted, but not handed to the
    crawler as work.
    """
    if prev_status == STATUS_DONE:
        # Re-open only if it STILL comes back empty and the backoff has elapsed.
        # Demand is the trigger; a topic nobody searches again is never re-crawled.
        if result_count <= DISCOVERY_THRESHOLD and retry_due:
            return STATUS_PENDING
        return STATUS_DONE
    if result_count > DISCOVERY_THRESHOLD:
        return STATUS_NONE
    if searches >= MIN_SEARCHES_TO_PROMOTE and distinct_days >= MIN_DISTINCT_DAYS_TO_PROMOTE:
        return STATUS_PENDING
    return STATUS_NONE


class SearchAnalyticsStore(Protocol):
    def record_search(self, query: str, result_count: int) -> None: ...
    def pending_discovery(self, limit: int) -> list[str]: ...
    def mark_discovered(self, queries: list[str]) -> int: ...
    def summary(self, limit: int = 20) -> dict: ...
    def prune(self, older_than_days: int = QUERY_RETENTION_DAYS) -> int: ...


class InMemorySearchAnalyticsStore:
    """The no-DB fallback. Used by tests, dev, and any deploy missing DATABASE_URL.

    The module docstring above calls this bounded because it keeps one row per
    normalized query rather than one per search. That bounds it against *volume*
    but not against *cardinality*: the key is a caller-supplied string, so
    distinct queries grow the map without limit for the life of the process. The
    Postgres store below has a table to hold them; this one has a cap and drops
    the queries nobody has searched in a long time, which is the right thing to
    lose from a discovery queue.
    """

    #: Roughly a few MB of QueryStat at the cap. Far above any real dev or test
    #: run, so the eviction path is a safety net rather than routine behaviour.
    MAX_QUERIES = 50_000

    def __init__(self, max_queries: int = MAX_QUERIES) -> None:
        self._rows: BoundedDict[QueryStat] = BoundedDict(max_queries)

    def record_search(self, query: str, result_count: int, *, today: str | None = None) -> None:
        q = normalize_query(query)
        if not q:
            return
        day = today or _utc_today()
        prev = self._rows.get(q)
        searches = (prev.searches if prev else 0) + 1
        days = (prev.distinct_days if prev else 0) + (1 if not prev or prev.last_seen_day != day else 0)
        retry_due = bool(prev and prev.next_attempt_day and day >= prev.next_attempt_day)
        status = _next_status(
            prev.discovery_status if prev else STATUS_NONE,
            result_count,
            searches,
            days,
            retry_due,
        )
        self._rows[q] = QueryStat(
            q, searches, result_count, status, days, day,
            prev.attempts if prev else 0,
            prev.next_attempt_day if prev else "",
        )

    def pending_discovery(self, limit: int) -> list[str]:
        pending = [r for r in self._rows.values() if r.discovery_status == STATUS_PENDING]
        pending.sort(key=lambda r: r.searches, reverse=True)  # most-wanted first
        return [r.query for r in pending[:limit]]

    def mark_discovered(self, queries: list[str]) -> int:
        marked = 0
        for query in queries:
            q = normalize_query(query)
            row = self._rows.get(q)
            if row and row.discovery_status != STATUS_DONE:
                attempts = row.attempts + 1
                self._rows[q] = QueryStat(
                    q, row.searches, row.last_result_count, STATUS_DONE,
                    row.distinct_days, row.last_seen_day,
                    attempts, _add_days(row.last_seen_day, discovery_backoff_days(row.attempts)),
                )
                marked += 1
        return marked

    def prune(self, older_than_days: int = QUERY_RETENTION_DAYS) -> int:
        """No-op: this store is already bounded by `MAX_QUERIES` and dies with the
        process. Present so both stores satisfy the same protocol."""
        return 0

    def summary(self, limit: int = 20) -> dict:
        rows = sorted(self._rows.values(), key=lambda r: r.searches, reverse=True)
        return {
            "total_queries": len(self._rows),
            "top_queries": [
                {"query": r.query, "searches": r.searches, "results": r.last_result_count}
                for r in rows[:limit]
            ],
            "zero_result_queries": [r.query for r in rows if r.last_result_count == 0][:limit],
            "pending_discovery": sum(
                1 for r in self._rows.values() if r.discovery_status == STATUS_PENDING
            ),
        }


# +1 when this sighting lands on a later UTC day than the previous one, else +0.
# A SQL fragment rather than a bind parameter because it must be evaluated per-row
# against the pre-update `last_seen`. Contains no user input.
_NEW_DAY_INC = (
    "(CASE WHEN (search_query.last_seen AT TIME ZONE 'UTC')::date"
    "          < (now() AT TIME ZONE 'UTC')::date THEN 1 ELSE 0 END)"
)

_SCHEMA_DDL = """
CREATE TABLE IF NOT EXISTS search_query (
    query             TEXT PRIMARY KEY,
    searches          INTEGER NOT NULL DEFAULT 0,
    last_result_count INTEGER NOT NULL DEFAULT 0,
    discovery_status  TEXT NOT NULL DEFAULT 'none',
    first_seen        TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_seen         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS search_query_discovery_idx
    ON search_query (discovery_status, searches DESC);
-- Added after the table shipped, so it must be idempotent for existing rows.
-- Counts the number of distinct CALENDAR DAYS a query has been seen on, which is
-- the promotion gate's burst filter. Existing rows start at 1 (the day they were
-- last seen), which is correct: they have no history to reconstruct.
ALTER TABLE search_query ADD COLUMN IF NOT EXISTS distinct_days INTEGER NOT NULL DEFAULT 1;
-- How many times the crawler has been sent after this query, and the earliest it
-- may be sent again. Together these turn `done` from a terminal state into an
-- exponentially widening one — see `discovery_backoff_days`.
ALTER TABLE search_query ADD COLUMN IF NOT EXISTS attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE search_query ADD COLUMN IF NOT EXISTS next_attempt_at TIMESTAMPTZ;
"""


class PostgresSearchAnalyticsStore:
    def __init__(self, conn: Runner) -> None:
        """`conn` exposes **`run(fn)`** — `pg.ResilientConnection` from the API,
        `pg.DirectConnection` from the crawl job. Never a bare psycopg connection.

        This used to call `self._conn.cursor()` here and in four more places. The
        API passes a `ResilientConnection`, which has no `cursor()`, so every one
        of them raised `AttributeError` in production — see the module docstring
        note on why nothing caught it.
        """
        self._conn = conn
        self._conn.run(lambda cur: cur.execute(_SCHEMA_DDL))

    def record_search(self, query: str, result_count: int) -> None:
        """Count one search, and promote the query to a discovery target only once
        it clears the repetition gate.

        A first sighting is never `pending` — the INSERT branch always writes
        `'none'`, because one search is a data point, not a coverage gap.

        The UPDATE branch recomputes both counters and applies the gate **in SQL**,
        so the decision is made against committed state under the row lock rather
        than against a value read a moment earlier. Two concurrent searches for the
        same query would otherwise both see the pre-increment count and neither
        would promote.

        The day comparison is pinned to UTC so the boundary does not move with the
        server's timezone.
        """
        q = normalize_query(query)
        if not q:
            return
        self._conn.run(
            lambda cur: cur.execute(
                "INSERT INTO search_query "
                "  (query, searches, last_result_count, discovery_status, distinct_days) "
                "VALUES (%s, 1, %s, 'none', 1) "
                "ON CONFLICT (query) DO UPDATE SET "
                "  searches = search_query.searches + 1, "
                "  last_result_count = EXCLUDED.last_result_count, "
                f"  distinct_days = search_query.distinct_days + {_NEW_DAY_INC}, "
                "  discovery_status = CASE "
                # A done target re-opens only if it STILL returns nothing AND the
                # backoff window has elapsed. Must precede the sticky-done branch.
                "    WHEN search_query.discovery_status = 'done' "
                "     AND EXCLUDED.last_result_count <= %s "
                "     AND search_query.next_attempt_at IS NOT NULL "
                "     AND search_query.next_attempt_at <= now() THEN 'pending' "
                "    WHEN search_query.discovery_status = 'done' THEN 'done' "
                "    WHEN EXCLUDED.last_result_count > %s THEN 'none' "
                "    WHEN search_query.searches + 1 >= %s "
                f"     AND search_query.distinct_days + {_NEW_DAY_INC} >= %s THEN 'pending' "
                "    ELSE 'none' END, "
                "  last_seen = now()",
                (
                    q,
                    result_count,
                    DISCOVERY_THRESHOLD,  # re-open branch
                    DISCOVERY_THRESHOLD,  # "has results now" branch
                    MIN_SEARCHES_TO_PROMOTE,
                    MIN_DISTINCT_DAYS_TO_PROMOTE,
                ),
            )
        )

    def pending_discovery(self, limit: int) -> list[str]:
        """Queries the crawler should go looking for.

        **This leg is demand-driven; the crawler's other three are supply-driven,
        and that asymmetry is the design.** `harvest_everything` (platform
        listings), the citation graph and `harvest_web_lists` all go and fetch
        whatever is out there on a schedule — they need no input. This one only
        ever returns what people actually searched for and did not find.

        So the obvious future "improvement" — top this list up from a curated
        topic list, or seed it on a timer when it comes back empty so the leg
        "does something" every night — would break it on purpose. An empty queue
        is the correct output when nobody searched for anything missing, and a
        timer would convert a signal about real demand into a second
        supply-driven leg that happens to be worded like a demand one.

        If this returns [] on every run, that is information, not a bug.
        """
        return self._conn.run(lambda cur: _pending_discovery_on(cur, limit))

    def mark_discovered(self, queries: list[str]) -> int:
        normalized = [normalize_query(q) for q in queries if normalize_query(q)]
        if not normalized:
            return 0
        return self._conn.run(lambda cur: _mark_discovered_on(cur, normalized))

    def prune(self, older_than_days: int = QUERY_RETENTION_DAYS) -> int:
        """Drop queries nobody has searched in `older_than_days`. Returns the count.

        Retention is a decision, not an oversight — see `QUERY_RETENTION_DAYS`.
        Called from the crawl job, which already runs daily against this table.
        """
        return self._conn.run(lambda cur: _prune_on(cur, older_than_days))

    def summary(self, limit: int = 20) -> dict:
        return self._conn.run(lambda cur: _summary_on(cur, limit))


# SQL bodies as module-level `fn(cur, …)` callables: `run` owns the cursor and may
# open a second one after a reconnect, so nothing may capture one across calls.


def _pending_discovery_on(cur, limit: int) -> list[str]:
    cur.execute(
        "SELECT query FROM search_query WHERE discovery_status = 'pending' "
        "ORDER BY searches DESC, last_seen DESC LIMIT %s",
        (limit,),
    )
    return [r[0] for r in cur.fetchall()]


def _mark_discovered_on(cur, normalized: list[str]) -> int:
    """Mark targets handled, and schedule the earliest they may re-open.

    `attempts` drives an exponential backoff (2, 4, 8, 16, capped at 30 days) so a
    genuinely nonexistent topic costs at most one crawl per window instead of one
    a night. The curve is `discovery_backoff_days`; it is expressed in SQL here so
    the increment and the schedule are written under the same row lock.
    """
    cur.execute(
        "UPDATE search_query SET "
        "  discovery_status = 'done', "
        "  attempts = attempts + 1, "
        "  next_attempt_at = now() + make_interval("
        "    days => LEAST(POWER(2, attempts + 1)::int, %s)) "
        "WHERE query = ANY(%s) AND discovery_status <> 'done'",
        (MAX_DISCOVERY_BACKOFF_DAYS, normalized),
    )
    return cur.rowcount


def _prune_on(cur, older_than_days: int) -> int:
    cur.execute(
        "DELETE FROM search_query WHERE last_seen < now() - make_interval(days => %s)",
        (older_than_days,),
    )
    return cur.rowcount


def _summary_on(cur, limit: int) -> dict:
    cur.execute("SELECT count(*) FROM search_query")
    total = cur.fetchone()[0]
    cur.execute(
        "SELECT query, searches, last_result_count FROM search_query "
        "ORDER BY searches DESC LIMIT %s",
        (limit,),
    )
    top = [{"query": q, "searches": s, "results": c} for q, s, c in cur.fetchall()]
    cur.execute(
        "SELECT query FROM search_query WHERE last_result_count = 0 "
        "ORDER BY searches DESC LIMIT %s",
        (limit,),
    )
    zero = [r[0] for r in cur.fetchall()]
    cur.execute("SELECT count(*) FROM search_query WHERE discovery_status = 'pending'")
    pending = cur.fetchone()[0]
    return {
        "total_queries": total,
        "top_queries": top,
        "zero_result_queries": zero,
        "pending_discovery": pending,
    }
