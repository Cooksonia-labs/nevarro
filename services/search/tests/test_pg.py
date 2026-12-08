"""Tests for the resilient Postgres connection wrapper.

The search service is long-lived; over days its single Postgres connection gets
closed out from under it (server restart, idle timeout, laptop sleep, the dev
DB's migrate/db-push connection drops). A naive cached connection then wedges
every DB endpoint (/discover, /subscriptions, /alerts) with 500s until a manual
restart. `ResilientConnection` must reopen on demand and retry once.
"""

from __future__ import annotations

import psycopg
import pytest

from app.pg import ResilientConnection


class _FakeCursor:
    def __init__(self, conn: "_FakeConn") -> None:
        self._conn = conn

    def __enter__(self) -> "_FakeCursor":
        return self

    def __exit__(self, *exc: object) -> bool:
        return False

    def execute(self, *args: object) -> None:
        if self._conn.closed:
            raise psycopg.OperationalError("the connection is closed")
        if self._conn.raises:
            # Simulate the server dropping the socket mid-operation.
            self._conn.closed = True
            raise psycopg.OperationalError("server closed the connection unexpectedly")
        self._conn.calls.append(args)

    def scalar(self) -> int:
        return 1


class _FakeConn:
    def __init__(self, raises: bool = False) -> None:
        self.closed = False
        self.raises = raises
        self.calls: list[object] = []

    def cursor(self) -> _FakeCursor:
        if self.closed:
            raise psycopg.OperationalError("the connection is closed")
        return _FakeCursor(self)

    def close(self) -> None:
        self.closed = True


def test_opens_lazily_and_runs() -> None:
    conns: list[_FakeConn] = []

    def connect() -> _FakeConn:
        c = _FakeConn()
        conns.append(c)
        return c

    rc = ResilientConnection(connect)
    assert conns == []  # nothing opened until first use
    out = rc.run(lambda cur: (cur.execute("SELECT 1"), cur.scalar())[1])
    assert out == 1
    assert len(conns) == 1


def test_reconnects_after_connection_dropped_between_calls() -> None:
    """The dominant failure mode: the connection is found already-closed."""
    conns: list[_FakeConn] = []

    def connect() -> _FakeConn:
        c = _FakeConn()
        conns.append(c)
        return c

    rc = ResilientConnection(connect)
    rc.run(lambda cur: cur.execute("SELECT 1"))
    conns[0].close()  # idle drop / server restart between requests

    # Next call must transparently reconnect instead of raising.
    out = rc.run(lambda cur: (cur.execute("SELECT 1"), cur.scalar())[1])
    assert out == 1
    assert len(conns) == 2  # reconnected


def test_retries_once_when_connection_drops_mid_operation() -> None:
    conns: list[_FakeConn] = []

    def connect() -> _FakeConn:
        # First connection drops mid-execute; the replacement is healthy.
        c = _FakeConn(raises=len(conns) == 0)
        conns.append(c)
        return c

    rc = ResilientConnection(connect)
    out = rc.run(lambda cur: (cur.execute("SELECT 1"), cur.scalar())[1])
    assert out == 1
    assert len(conns) == 2  # retried on a fresh connection


def test_does_not_mask_real_query_errors() -> None:
    """A genuine SQL error (not a dropped connection) must propagate, not retry."""
    conns: list[_FakeConn] = []

    def connect() -> _FakeConn:
        c = _FakeConn()
        conns.append(c)
        return c

    rc = ResilientConnection(connect)

    def boom(cur: _FakeCursor) -> None:
        raise psycopg.ProgrammingError("syntax error")

    with pytest.raises(psycopg.ProgrammingError):
        rc.run(boom)
    assert len(conns) == 1  # opened once, no retry on a real error
