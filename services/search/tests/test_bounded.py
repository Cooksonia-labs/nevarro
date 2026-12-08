"""Bounded containers, and the three module-level maps that now use them.

Each of those maps was keyed on something a caller chooses — a query string, a
publisher domain — so each grew for the life of the uvicorn process with nothing
that could ever remove an entry. These tests pin the cap and, more importantly,
pin *which* entry is dropped: a cap that evicts the wrong thing is a correctness
regression dressed up as a memory fix.
"""

from app.analytics import InMemorySearchAnalyticsStore
from app.bounded import BoundedDict, BoundedSet, evict_to_cap


class TestBoundedSet:
    def test_holds_members_below_the_cap(self):
        s = BoundedSet(3)
        s.update(["a", "b"])
        assert "a" in s and "b" in s
        assert len(s) == 2

    def test_evicts_the_oldest_past_the_cap(self):
        s = BoundedSet(3)
        s.update(["a", "b", "c", "d"])
        assert len(s) == 3
        assert "a" not in s  # oldest went
        assert "d" in s

    def test_re_adding_refreshes_position(self):
        s = BoundedSet(3)
        s.update(["a", "b", "c"])
        s.add("a")  # a is now the newest, so b is the oldest
        s.add("d")
        assert "a" in s
        assert "b" not in s

    def test_rejects_a_nonsense_cap(self):
        for bad in (0, -1):
            try:
                BoundedSet(bad)
            except ValueError:
                continue
            raise AssertionError(f"BoundedSet({bad}) should have raised")


class TestBoundedDict:
    def test_evicts_least_recently_written(self):
        d: BoundedDict[int] = BoundedDict(2)
        d["a"] = 1
        d["b"] = 2
        d["a"] = 3  # rewriting a makes b the oldest
        d["c"] = 4
        assert d.get("a") == 3
        assert d.get("b") is None
        assert d.get("c") == 4
        assert len(d) == 2

    def test_values_reflect_evictions(self):
        d: BoundedDict[int] = BoundedDict(2)
        for i, key in enumerate("abc"):
            d[key] = i
        assert sorted(d.values()) == [1, 2]


class TestEvictToCap:
    def test_drops_only_enough_to_make_room(self):
        # The behaviour this replaces was `.clear()`, which threw away every
        # warm entry to make room for one — bounded, but a latency cliff where a
        # burst of queries all miss at once.
        m = {str(i): i for i in range(5)}
        dropped = evict_to_cap(m, 5)
        assert dropped == 1
        assert len(m) == 4
        assert "0" not in m  # oldest
        assert "4" in m  # newest survived

    def test_is_a_no_op_below_the_cap(self):
        m = {"a": 1}
        assert evict_to_cap(m, 5) == 0
        assert m == {"a": 1}


class TestAnalyticsStoreIsBounded:
    """The in-memory store is the no-DB fallback — tests, dev, and any deploy
    missing DATABASE_URL. Its key is a normalized user query, so cardinality is
    unbounded by definition."""

    def test_stops_growing_at_the_cap(self):
        store = InMemorySearchAnalyticsStore(max_queries=10)
        for i in range(100):
            store.record_search(f"query {i}", 5)
        assert store.summary()["total_queries"] == 10

    def test_a_repeatedly_searched_query_survives_the_churn(self):
        # The point of evicting on write rather than on insert: a popular query
        # keeps its place because every search rewrites it. Losing *that* row
        # while keeping 49,999 one-off typos would be the wrong trade.
        store = InMemorySearchAnalyticsStore(max_queries=5)
        for i in range(50):
            store.record_search("popular", 5)
            store.record_search(f"one off {i}", 5)

        summary = store.summary()
        assert summary["total_queries"] == 5
        assert summary["top_queries"][0]["query"] == "popular"
        assert summary["top_queries"][0]["searches"] == 50

    def test_discovery_queue_still_works_under_the_cap(self):
        store = InMemorySearchAnalyticsStore(max_queries=5)
        # Clear the promotion gate: one sighting is never a discovery target.
        for day in ("2026-01-01", "2026-01-02"):
            for _ in range(5):
                store.record_search("nothing here", 0, today=day)
        assert "nothing here" in store.pending_discovery(10)
        assert store.mark_discovered(["nothing here"]) == 1
        assert "nothing here" not in store.pending_discovery(10)


class TestLogoRecordedSetIsBounded:
    def test_recorded_domains_are_capped(self):
        from app import logo_store

        # The live leg pulls from Substack's open catalog, so the domain space
        # is whatever anyone ever searches for.
        assert isinstance(logo_store._recorded, BoundedSet)
        original = logo_store._recorded
        try:
            logo_store._recorded = BoundedSet(4)
            logo_store._recorded.update(f"d{i}.example.com" for i in range(50))
            assert len(logo_store._recorded) == 4
        finally:
            logo_store._recorded = original
