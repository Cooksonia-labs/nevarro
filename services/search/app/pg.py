"""A self-healing Postgres connection.

The search service is long-lived (days), but it held a single psycopg connection
opened once at startup and cached forever. When that connection dropped — server
restart, idle timeout, laptop sleep, or the dev DB's migrate/db-push connection
drops — every DB-backed endpoint (/discover, /subscriptions, /alerts,
/notifications) returned 500 until someone manually restarted the service, because
the store never reconnected.

`ResilientConnection` wraps a connection *factory* and reopens on demand: it
reconnects if the cached connection is gone before running, and retries once if
the connection drops mid-operation. Real query errors are not retried, so genuine
bugs still surface as errors instead of being silently masked.
"""

from __future__ import annotations

from typing import Callable, Protocol, TypeVar

import psycopg

T = TypeVar("T")


class Runner(Protocol):
    """The single interface a Postgres-backed store depends on.

    Naming it is the point. Two stores were written against `conn.cursor()` while
    production handed them a `ResilientConnection`, which has no `cursor()` — both
    raised `AttributeError` on every boot, and both had test doubles shaped like
    the mistake rather than like the collaborator. Neither store's `conn`
    parameter carried a type, so nothing could contradict them.

    Annotate every store's connection as `Runner` (or as `psycopg.Connection` if
    it genuinely takes a raw one) so the intended shape is checkable rather than
    remembered. See `followups/a-double-must-be-able-to-fail.md`.
    """

    def run(self, fn: Callable[["psycopg.Cursor"], T]) -> T: ...


class ResilientConnection:
    """Lazily-opened psycopg connection that reconnects if it has dropped.

    `connect` is a zero-arg callable returning a fresh (autocommit) psycopg
    connection. Use `run(fn)` to execute `fn(cursor)` against a live connection.
    """

    def __init__(self, connect: Callable[[], "psycopg.Connection"]) -> None:
        self._connect = connect
        self._conn: "psycopg.Connection | None" = None

    def _live(self) -> "psycopg.Connection":
        if self._conn is None or self._conn.closed:
            self._conn = self._connect()
        return self._conn

    def run(self, fn: Callable[["psycopg.Cursor"], T]) -> T:
        """Run `fn(cursor)` against a live connection.

        Reconnects up front if the cached connection is closed, and retries once
        on `OperationalError` (a dropped connection) with a fresh connection.
        """
        try:
            with self._live().cursor() as cur:
                return fn(cur)
        except psycopg.OperationalError:
            # The connection dropped (closed before use, or mid-operation). Throw
            # it away and retry once on a fresh one; a second failure propagates.
            self._conn = None
            with self._live().cursor() as cur:
                return fn(cur)


class DirectConnection:
    """`run(fn)` over a plain psycopg connection the caller owns.

    The batch jobs open a connection in a `with` block and manage its lifetime
    themselves, and they *want* a dropped connection to fail the job rather than
    be papered over — so `ResilientConnection`'s reconnect is wrong for them.

    They still need the same **`run(fn)`** surface, because a store that has to
    ask "which kind of connection am I holding?" is exactly how
    `PostgresEntityStore` and `PostgresSearchAnalyticsStore` both ended up
    calling `.cursor()` on something that does not have one. One interface,
    two implementations, chosen at the call site where the lifetime is known.
    """

    def __init__(self, conn) -> None:
        self._conn = conn

    def run(self, fn: Callable[["psycopg.Cursor"], T]) -> T:
        with self._conn.cursor() as cur:
            return fn(cur)
