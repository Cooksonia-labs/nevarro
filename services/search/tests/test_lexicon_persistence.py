"""Learned lexicon entries survive a restart.

Railway rebuilds this service on most commits and this repo commits several times
a day, so without persistence the vocabulary production teaches itself is lost
hourly and the interpreter pays to rediscover the same queries forever.

Two layers of test here, deliberately:

* **Hermetic** — a fake connection exposing *only* `run(fn)`, the degradation
  path, and the collision rule. These run everywhere, including CI.
* **Real SQL** — gated on `SEARCH_TEST_DATABASE_URL`. A fake cannot tell you
  whether `TEXT[]` binds or whether `ON CONFLICT` actually replaces, so this was
  run against a real Postgres 16 before shipping. It is skipped by default rather
  than deleted, so the check is one env var away rather than a rewrite.
"""

from __future__ import annotations

import os

import pytest

from app.lexicon import (
    InMemoryLexiconStore,
    LexiconEntry,
    PostgresLexiconStore,
    load_seed_lexicon,
    negative_entry,
)


class _RunOnlyConnection:
    """A connection exposing `run(fn)` and nothing else — no `cursor`.

    This is the shape the API actually passes (`pg.ResilientConnection`). Two
    stores in this service shipped production `AttributeError`s by calling
    `conn.cursor()` on it, and every one of those raised on the first call in
    production while every test passed. A double that *only* offers the real
    method is what makes that impossible to repeat.
    """

    def __init__(self) -> None:
        self.statements: list[str] = []
        self.rows: list[tuple] = []

    def run(self, fn):
        return fn(_RecordingCursor(self))


class _RecordingCursor:
    def __init__(self, conn: _RunOnlyConnection) -> None:
        self._conn = conn

    def execute(self, sql, params=None):
        self._conn.statements.append(sql)
        return self

    def fetchall(self):
        return self._conn.rows


def test_the_store_never_reaches_for_cursor() -> None:
    """Constructing and using the store against a run-only connection must work.
    If any method reaches for `conn.cursor()`, this raises AttributeError."""
    conn = _RunOnlyConnection()
    store = PostgresLexiconStore(conn)
    store.upsert(LexiconEntry(key="birkenstocks", terms=("sandals",), source="ai"))
    store.load_all()
    assert any("CREATE TABLE IF NOT EXISTS search_query_lexicon" in s for s in conn.statements)
    assert any("INSERT INTO search_query_lexicon" in s for s in conn.statements)
    assert any("SELECT key, meaning, terms" in s for s in conn.statements)


def test_the_schema_is_self_migrating() -> None:
    """No migration step owns this table — the service creates it on first boot,
    the same way analytics and the entity store do."""
    conn = _RunOnlyConnection()
    PostgresLexiconStore(conn)
    ddl = conn.statements[0]
    assert "CREATE TABLE IF NOT EXISTS" in ddl
    for column in ("key", "meaning", "terms", "categories", "source", "confidence"):
        assert column in ddl, column


def test_the_upsert_replaces_rather_than_duplicating() -> None:
    conn = _RunOnlyConnection()
    PostgresLexiconStore(conn).upsert(LexiconEntry(key="k", terms=("t",), source="ai"))
    insert = [s for s in conn.statements if "INSERT" in s][0]
    assert "ON CONFLICT (key) DO UPDATE SET" in insert
    assert "updated_at = now()" in insert


# --- what the boot path must guarantee --------------------------------------


def _build_with(store, monkeypatch):
    """Rebuild the lexicon the way `_build_lexicon` does, with `store` injected."""
    from app import db, main

    monkeypatch.setattr(db, "get_lexicon_store", lambda: store)
    monkeypatch.setattr(main, "get_lexicon_store", lambda: store)
    return main._build_lexicon()


def test_learned_entries_are_layered_onto_the_seed(monkeypatch) -> None:
    store = InMemoryLexiconStore()
    store.upsert(
        LexiconEntry(key="birkenstocks", terms=("sandals", "footwear"),
                     categories=("fashion",), source="ai", confidence=0.95)
    )
    lex = _build_with(store, monkeypatch)
    assert len(lex) == len(load_seed_lexicon()) + 1
    entry = lex.get("birkenstocks")
    assert entry is not None and entry.source == "ai"
    assert "sandals" in entry.terms


def test_a_failing_store_degrades_to_the_curated_baseline(monkeypatch) -> None:
    """A store that cannot be reached must leave the service serving the 24
    hand-written entries. Losing learned vocabulary degrades ranking; failing to
    boot loses search entirely."""

    class _Broken:
        def load_all(self):
            raise RuntimeError("postgres unreachable at startup")

        def upsert(self, entry):
            raise RuntimeError("postgres unreachable")

    lex = _build_with(_Broken(), monkeypatch)
    assert len(lex) == len(load_seed_lexicon())
    assert lex.get("maga") is not None, "the curated entries must still be there"


def test_a_curated_entry_wins_a_key_collision(monkeypatch) -> None:
    """The trigger never asks about a key the lexicon already resolves, so a
    collision means a human later added a seed entry for something the model had
    already guessed at — and the hand-written answer is the one to keep."""
    store = InMemoryLexiconStore()
    store.upsert(LexiconEntry(key="maga", terms=("wrong", "guess"), source="ai", confidence=0.5))
    lex = _build_with(store, monkeypatch)
    entry = lex.get("maga")
    assert entry is not None
    assert entry.source == "seed"
    assert "wrong" not in entry.terms
    assert "trump" in entry.terms


def test_a_negative_entry_persists(monkeypatch) -> None:
    """The most valuable thing to persist: 'we asked and there was nothing useful'
    is exactly what must not be paid for again after every redeploy."""
    store = InMemoryLexiconStore()
    store.upsert(negative_entry("winston jones"))
    lex = _build_with(store, monkeypatch)
    entry = lex.get("winston jones")
    assert entry is not None
    assert entry.resolves is False
    assert entry.source == "ai"


def test_learned_and_curated_entries_stay_distinguishable(monkeypatch) -> None:
    """A bad learned entry must be removable without touching the 24 curated
    ones — `source` is what makes that a one-line DELETE."""
    store = InMemoryLexiconStore()
    store.upsert(LexiconEntry(key="birkenstocks", terms=("sandals",), source="ai"))
    lex = _build_with(store, monkeypatch)
    learned = [e for e in lex.entries() if e.source == "ai"]
    curated = [e for e in lex.entries() if e.source == "seed"]
    assert [e.key for e in learned] == ["birkenstocks"]
    assert len(curated) == len(load_seed_lexicon())


# --- what the learning path must guarantee ----------------------------------


def _learn(store, interpretation, monkeypatch):
    """Run the background learning task with `store` and a canned answer."""
    from app import interpret, main

    monkeypatch.setattr(main, "get_lexicon_store", lambda: store)
    monkeypatch.setattr(main, "_lexicon", load_seed_lexicon())
    monkeypatch.setattr(
        main, "_interpreter", interpret.FakeInterpreter({"birkenstocks": interpretation})
    )
    main._interpret_and_learn("birkenstocks")


def test_a_learned_answer_is_written_to_the_store(monkeypatch) -> None:
    """The line the whole feature is. Every other test here checks that a
    persisted entry *loads*; without this one, deleting the `upsert` call from
    the learning path leaves the suite entirely green — verified by mutation —
    and production silently reverts to learning nothing durable.
    """
    from app.interpret import Interpretation

    store = InMemoryLexiconStore()
    _learn(
        store,
        Interpretation(
            understood=True,
            meaning="German sandal brand",
            terms=("sandals", "footwear", "shoes"),
            categories=("fashion",),
            confidence=0.9,
        ),
        monkeypatch,
    )
    rows = {e.key: e for e in store.load_all()}
    assert "birkenstocks" in rows, "the learned entry never reached the store"
    assert rows["birkenstocks"].source == "ai"
    assert "sandals" in rows["birkenstocks"].terms


def test_a_declined_answer_is_written_as_a_negative_entry(monkeypatch) -> None:
    """The other half, and the one that saves the most money: an unanswerable
    query must be recorded as asked-and-nothing-found, or every redeploy pays to
    ask about it again."""
    store = InMemoryLexiconStore()
    _learn(store, None, monkeypatch)
    rows = {e.key: e for e in store.load_all()}
    assert "birkenstocks" in rows
    assert rows["birkenstocks"].resolves is False


def test_a_store_failure_still_leaves_the_entry_live(monkeypatch) -> None:
    """Persisting second is deliberate: a database hiccup costs durability, never
    the improvement the searcher is about to get."""
    from app import main
    from app.interpret import Interpretation

    class _Broken:
        def load_all(self):
            return []

        def upsert(self, entry):
            raise RuntimeError("postgres unreachable")

    _learn(
        _Broken(),
        Interpretation(
            understood=True,
            meaning="German sandal brand",
            terms=("sandals",),
            categories=("fashion",),
            confidence=0.9,
        ),
        monkeypatch,
    )
    entry = main._lexicon.get("birkenstocks")
    assert entry is not None, "a failed persist must not lose the in-memory entry"
    assert "sandals" in entry.terms


# --- real SQL ----------------------------------------------------------------

_DSN = os.environ.get("SEARCH_TEST_DATABASE_URL")


@pytest.mark.skipif(not _DSN, reason="SEARCH_TEST_DATABASE_URL not set")
def test_real_postgres_round_trip() -> None:
    """The dialect check a fake cannot make: that `TEXT[]` binds, that `ON
    CONFLICT` replaces rather than duplicating, and that a negative entry
    survives with `resolves` still False.

    Verified against Postgres 16 before shipping:
      docker run -d --rm -e POSTGRES_USER=nevarro -e POSTGRES_PASSWORD=nevarro \\
        -e POSTGRES_DB=nevarro -p 5462:5432 postgres:16-alpine
      SEARCH_TEST_DATABASE_URL=postgresql://nevarro:nevarro@localhost:5462/nevarro pytest
    """
    import psycopg

    from app.pg import ResilientConnection

    conn = ResilientConnection(lambda: psycopg.connect(_DSN, autocommit=True))
    conn.run(lambda cur: cur.execute("DROP TABLE IF EXISTS search_query_lexicon"))
    store = PostgresLexiconStore(conn)

    store.upsert(
        LexiconEntry(key="birkenstocks", meaning="German sandals",
                     terms=("sandals", "footwear"), categories=("fashion",),
                     source="ai", confidence=0.95)
    )
    store.upsert(negative_entry("winston jones"))

    rows = {e.key: e for e in store.load_all()}
    assert rows["birkenstocks"].terms == ("sandals", "footwear")
    assert rows["birkenstocks"].categories == ("fashion",)
    assert rows["birkenstocks"].confidence == pytest.approx(0.95)
    assert rows["winston jones"].resolves is False

    store.upsert(LexiconEntry(key="birkenstocks", terms=("clogs",), source="ai", confidence=0.8))
    rows = {e.key: e for e in store.load_all()}
    assert len(rows) == 2, "ON CONFLICT must replace, not duplicate"
    assert rows["birkenstocks"].terms == ("clogs",)


# --- what /health must be able to tell apart ---------------------------------


def _health() -> dict:
    from fastapi.testclient import TestClient

    from app.main import app

    return TestClient(app).get("/health").json()


def test_health_names_which_store_answered_and_how_much_was_learned() -> None:
    """`lexicon_size` alone is ambiguous after a restart, and that ambiguity is
    the entire reason this feature was armed three times without anyone being
    able to say what it was doing. 24 could mean "learned nothing yet" or "the
    store failed and we degraded to the seed" — opposite responses.

    It matters more than it looks: production Postgres has no TCP proxy, so it
    cannot be queried from a laptop. One curl is the only ground truth there is.
    """
    body = _health()
    assert body["lexicon_store"] in {"postgres", "memory", "unavailable"}
    assert body["lexicon_learned"] == body["lexicon_size"] - len(load_seed_lexicon())


def test_health_counts_learned_entries_rather_than_reporting_zero(monkeypatch) -> None:
    """With no store the default app has nothing learned, so every other
    assertion here is satisfied by a hardcoded 0 — verified by mutation. This is
    the only test that distinguishes a real count, and it is the exact number the
    redeploy oracle reads."""
    from app import main

    store = InMemoryLexiconStore()
    store.upsert(LexiconEntry(key="birkenstocks", terms=("sandals",), source="ai"))
    store.upsert(negative_entry("winston jones"))
    monkeypatch.setattr(main, "get_lexicon_store", lambda: store)
    monkeypatch.setattr(main, "_lexicon", main._build_lexicon())
    body = _health()
    assert body["lexicon_learned"] == 2
    assert body["lexicon_size"] == len(load_seed_lexicon()) + 2


def test_health_reports_a_broken_store_as_broken_not_as_empty(monkeypatch) -> None:
    """The distinction the redeploy test depends on."""
    from app import main

    class _Broken:
        def load_all(self):
            raise RuntimeError("postgres unreachable at startup")

        def upsert(self, entry):
            raise RuntimeError("postgres unreachable")

    monkeypatch.setattr(main, "get_lexicon_store", lambda: _Broken())
    monkeypatch.setattr(main, "_lexicon", main._build_lexicon())
    body = _health()
    assert body["lexicon_store"] == "unavailable"
    assert body["lexicon_learned"] == 0
    assert body["lexicon_size"] == len(load_seed_lexicon()), "must still serve the seed"


def test_health_reports_a_working_store_as_postgres_shaped(monkeypatch) -> None:
    from app import main

    conn = _RunOnlyConnection()
    monkeypatch.setattr(main, "get_lexicon_store", lambda: PostgresLexiconStore(conn))
    monkeypatch.setattr(main, "_lexicon", main._build_lexicon())
    assert _health()["lexicon_store"] == "postgres"
