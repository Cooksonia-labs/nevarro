"""The crawl job's Typesense reindex hook: no-op when unconfigured, and pushes
the freshly-grown catalog (seed + discovered) when a client is available."""

import types

import app.typesense_index as ti
from app.catalog import load_seed_catalog
from app.crawl.expander import DiscoveredNewsletter
from app.crawl.run import _reindex_typesense
from app.crawl.store import InMemoryDiscoveredStore


def _settings(host: str) -> types.SimpleNamespace:
    return types.SimpleNamespace(
        typesense_host=host, typesense_collection="newsletters", typesense_embed_dimensions=0
    )


def test_reindex_noop_when_typesense_unconfigured(monkeypatch):
    monkeypatch.setattr(ti, "build_client", lambda _s: None)
    assert _reindex_typesense(_settings(""), InMemoryDiscoveredStore()) is None


def test_reindex_pushes_seed_plus_discovered(monkeypatch):
    captured = {}

    class _StubIndex:
        def __init__(self, catalog, client, collection, *, embed_dimensions=0):
            captured["docs"] = len(catalog.newsletters)

        def reindex(self):
            return captured["docs"]

    monkeypatch.setattr(ti, "build_client", lambda _s: object())  # non-None client
    monkeypatch.setattr(ti, "TypesenseCatalogIndex", _StubIndex)

    store = InMemoryDiscoveredStore()
    store.upsert_many([DiscoveredNewsletter("x.substack.com", "substack", 1)])

    count = _reindex_typesense(_settings("typesense.local"), store)
    # Reindexed the whole seed catalog plus the one discovered newsletter. Sized
    # off the seed itself, not a literal: the count moves whenever the catalog
    # gains or loses a row, and this test is about the +1, not the catalog size.
    assert count == captured["docs"]
    assert count == len(load_seed_catalog().newsletters) + 1
