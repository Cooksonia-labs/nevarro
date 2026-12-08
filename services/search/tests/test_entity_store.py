"""Entity persistence: in-memory round-trip + the Postgres store's SQL against a
fake connection (no real DB, so it runs in CI)."""

from app.entities import Creator, EntityGraph, Publication
from app.entity_store import InMemoryEntityStore, PostgresEntityStore


def _graph():
    g = EntityGraph()
    g.add_creator(Creator(id="codie-sanchez", name="Codie Sanchez", topics=("business",),
                          description="contrarian", social=(("twitter", "https://x.com/codie"),)))
    g.add_publication(Publication(id="contrarian.com", title="Contrarian Thinking",
                                  creator_id="codie-sanchez", creator_name="Codie Sanchez",
                                  domain="contrarian.com", subscribers=1000, topics=("business",)))
    return g


def test_inmemory_store_round_trips_graph():
    store = InMemoryEntityStore()
    new_c, new_p = store.save_graph(_graph())
    assert (new_c, new_p) == (1, 1)
    loaded = store.load_graph()
    assert set(loaded.creators) == {"codie-sanchez"}
    assert set(loaded.publications) == {"contrarian.com"}
    # the creator<->publication edge is reconstructed from creator_id
    pubs = loaded.publications_for_creator("codie-sanchez")
    assert [p.id for p in pubs] == ["contrarian.com"]
    assert loaded.creators["codie-sanchez"].social == (("twitter", "https://x.com/codie"),)


def test_inmemory_store_second_save_counts_no_new():
    store = InMemoryEntityStore()
    store.save_graph(_graph())
    assert store.save_graph(_graph()) == (0, 0)  # already persisted


# --- Postgres store against a fake connection --------------------------------

class _FakeCursor:
    def __init__(self, fetchall_queue):
        self.executed = []
        self._fetchall = list(fetchall_queue)

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def execute(self, sql, params=None):
        self.executed.append((sql, params))

    def fetchone(self):
        return (True,)  # every upsert reports "inserted"

    def fetchall(self):
        return self._fetchall.pop(0) if self._fetchall else []


class _FakeConn:
    """Shaped like `pg.ResilientConnection`, which is what production passes.

    It exposes **`run(fn)` only** — deliberately no `cursor()`. The previous
    double had a `cursor()` and no `run()`, which is the inverse of the real
    collaborator, so the suite happily verified four calls that raised
    `AttributeError` the moment they met a real connection. A double that is
    easier to satisfy than the real thing tests nothing.
    """

    def __init__(self, fetchall_queue=()):
        self._cursor = _FakeCursor(fetchall_queue)

    def run(self, fn):
        return fn(self._cursor)


def test_postgres_store_creates_schema_and_upserts():
    conn = _FakeConn()
    store = PostgresEntityStore(conn)  # runs DDL in constructor
    assert any("CREATE TABLE IF NOT EXISTS search_entity_creator" in sql
               for sql, _ in conn._cursor.executed)
    new_c, new_p = store.save_graph(_graph())
    assert (new_c, new_p) == (1, 1)
    sqls = " ".join(sql for sql, _ in conn._cursor.executed)
    assert "INSERT INTO search_entity_creator" in sqls
    assert "INSERT INTO search_entity_publication" in sqls


def test_postgres_store_works_through_a_real_resilient_connection():
    """The regression. Drives the store through the *actual* `ResilientConnection`
    that `db.get_entity_store` builds, not a hand-shaped double.

    Before the fix this raised `AttributeError: 'ResilientConnection' object has
    no attribute 'cursor'` in the constructor — in production, on every boot,
    swallowed by `main._build_entity_layer` so the service silently degraded to
    catalog-only entities. The suite passed throughout, because its double had a
    `cursor()` the real class does not.

    Using the real class here means the two cannot drift apart again: change
    `ResilientConnection`'s API and this test fails.
    """
    from app.pg import ResilientConnection

    cursor = _FakeCursor([])

    class _PsycopgLike:
        closed = False

        def cursor(self):
            return cursor

    conn = ResilientConnection(lambda: _PsycopgLike())
    store = PostgresEntityStore(conn)  # constructor runs the DDL

    assert any(
        "CREATE TABLE IF NOT EXISTS search_entity_creator" in sql
        for sql, _ in cursor.executed
    )
    assert store.save_graph(_graph()) == (1, 1)


def test_postgres_store_load_graph_parses_rows():
    creator_rows = [("codie-sanchez", "Codie Sanchez", ["cs"], "contrarian", "", "",
                     ["business"], [["twitter", "https://x.com/codie"]], "live")]
    pub_rows = [("contrarian.com", "Contrarian Thinking", "", "codie-sanchez", "Codie Sanchez",
                 "contrarian.com", "https://contrarian.com/", "substack", "business",
                 ["business"], 1000, "live")]
    conn = _FakeConn(fetchall_queue=[creator_rows, pub_rows])
    graph = PostgresEntityStore(conn).load_graph()
    assert graph.creators["codie-sanchez"].aliases == ("cs",)
    assert graph.creators["codie-sanchez"].social == (("twitter", "https://x.com/codie"),)
    assert graph.publications["contrarian.com"].subscribers == 1000
    assert [p.id for p in graph.publications_for_creator("codie-sanchez")] == ["contrarian.com"]
