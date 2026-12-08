"""Unit tests for the Typesense-backed catalog index.

These run without a live Typesense server: a fake client captures the search
params the index builds and returns canned responses, so the query-construction
and hit-mapping logic is fully covered in CI. One opt-in integration test hits a
real server when `TYPESENSE_TEST_HOST` is set.
"""

from __future__ import annotations

import os

import pytest

from app.catalog import Catalog, Newsletter
from app.lexicon import load_seed_lexicon
from app.search import SearchHit
from app.typesense_index import (
    ENRICHMENT_VERSION,
    TypesenseCatalogIndex,
    collection_schema,
    newsletter_document,
)


def _nl(name: str, domain: str, **kw) -> Newsletter:
    return Newsletter(
        name=name,
        domain=domain,
        signup_url=f"https://{domain}/",
        provider=kw.get("provider", "custom"),
        category=kw.get("category", "tech"),
        description=kw.get("description", ""),
        region=kw.get("region", "Global"),
        subscribers=kw.get("subscribers", 0),
        pagerank=kw.get("pagerank", 0.0),
        author=kw.get("author", ""),
        keywords=tuple(kw.get("keywords", ())),
    )


# --- fake Typesense client -------------------------------------------------


class _FakeDocuments:
    def __init__(self, store: dict) -> None:
        self._store = store

    def import_(self, docs, opts):
        self._store["imported"] = list(docs)
        self._store["import_opts"] = opts
        return [{"success": True} for _ in docs]

    def search(self, params):
        self._store["last_search"] = params
        return self._store.get("response", {"found": 0, "hits": []})


class _FakeCollection:
    def __init__(self, store: dict) -> None:
        self.documents = _FakeDocuments(store)
        self._store = store

    def delete(self):
        self._store["deleted"] = True

    def retrieve(self):
        return {"num_documents": len(self._store.get("imported", []))}


class _FakeCollections:
    def __init__(self, store: dict) -> None:
        self._store = store

    def create(self, schema):
        self._store["created_schema"] = schema

    def __getitem__(self, name):
        return _FakeCollection(self._store)


class FakeClient:
    def __init__(self) -> None:
        self.store: dict = {}
        self.collections = _FakeCollections(self.store)


def _index(*newsletters: Newsletter, client: FakeClient | None = None) -> TypesenseCatalogIndex:
    client = client or FakeClient()
    return TypesenseCatalogIndex(Catalog(newsletters=list(newsletters)), client, "newsletters")


# --- schema + document -----------------------------------------------------


def test_collection_schema_has_expected_shape():
    schema = collection_schema("newsletters")
    assert schema["name"] == "newsletters"
    assert schema["default_sorting_field"] == "rank_score"
    names = {f["name"] for f in schema["fields"]}
    assert {"name", "author", "keywords", "region", "subscribers", "pagerank", "rank_score"} <= names
    region = next(f for f in schema["fields"] if f["name"] == "region")
    assert region["facet"] is True


def test_collection_schema_declares_ai_metadata_fields():
    fields = collection_schema("newsletters")["fields"]
    ai = ["topics", "entities", "summary", "importance_score", "engagement_score",
          "enrichment_version"]
    for name in ai:
        field = next((f for f in fields if f["name"] == name), None)
        assert field is not None, f"missing field {name}"
        assert field.get("optional") is True, f"{name} must be optional"
    # No embedding vector field unless a dimension is provisioned.
    assert not any(f["name"] == "embedding" for f in fields)


def test_collection_schema_provisions_embedding_when_dimensions_set():
    fields = collection_schema("newsletters", embed_dimensions=256)["fields"]
    emb = next(f for f in fields if f["name"] == "embedding")
    assert emb["type"] == "float[]"
    assert emb["num_dim"] == 256
    assert emb["optional"] is True


def test_newsletter_document_keys_on_domain():
    doc = newsletter_document(_nl("Money Stuff", "money.substack.com", author="Matt Levine"))
    assert doc["id"] == "money.substack.com"
    assert doc["label"] == "money"
    assert doc["author"] == "Matt Levine"
    assert isinstance(doc["keywords"], list)
    assert "rank_score" in doc


def test_newsletter_document_defaults_ai_metadata():
    doc = newsletter_document(_nl("A", "a.com"))
    assert doc["topics"] == []
    assert doc["entities"] == []
    assert doc["importance_score"] == 0.0
    assert doc["engagement_score"] == 0.0
    assert ENRICHMENT_VERSION == 1


def test_rank_score_rewards_authority_and_popularity():
    high = newsletter_document(_nl("A", "a.com", pagerank=0.9, subscribers=1_000_000))
    low = newsletter_document(_nl("B", "b.com", pagerank=0.0, subscribers=0))
    assert high["rank_score"] > low["rank_score"]


# --- reindex ---------------------------------------------------------------


def test_reindex_upserts_all_newsletters():
    client = FakeClient()
    index = _index(_nl("A", "a.com"), _nl("B", "b.com"), client=client)
    count = index.reindex()
    assert count == 2
    assert client.store["import_opts"] == {"action": "upsert"}
    assert {d["id"] for d in client.store["imported"]} == {"a.com", "b.com"}


def test_reindex_recreate_drops_first():
    client = FakeClient()
    _index(_nl("A", "a.com"), client=client).reindex(recreate=True)
    assert client.store.get("deleted") is True
    assert "created_schema" in client.store


# --- query construction ----------------------------------------------------


def test_search_builds_keyword_params():
    client = FakeClient()
    _index(_nl("AI Weekly", "ai.com"), client=client).search("ai", limit=5)
    params = client.store["last_search"]
    assert params["q"] == "ai"
    assert params["query_by"].startswith("name")
    assert params["sort_by"] == "_text_match:desc,rank_score:desc"
    assert "filter_by" not in params


def test_search_extracts_region_into_facet():
    client = FakeClient()
    _index(_nl("The Peak", "thepeak.co", region="Canada"), client=client).search("canadian tech")
    params = client.store["last_search"]
    assert params["filter_by"] == "region:=`Canada`"
    assert params["q"] == "tech"  # region word stripped from the query terms


def test_search_region_param_overrides_inferred():
    client = FakeClient()
    _index(_nl("X", "x.com"), client=client).search("tech", region="India")
    assert client.store["last_search"]["filter_by"] == "region:=`India`"


def test_search_browses_when_only_region_and_filler():
    client = FakeClient()
    _index(_nl("X", "x.com"), client=client).search("popular newsletters")
    params = client.store["last_search"]
    assert params["q"] == "*"
    assert params["sort_by"] == "rank_score:desc"


def test_search_empty_query_returns_empty_without_calling_typesense():
    client = FakeClient()
    hits = _index(_nl("X", "x.com"), client=client).search("   ")
    assert hits == []
    assert "last_search" not in client.store


def test_search_enables_prefix_matching_for_search_as_you_type():
    """Typesense does prefix matching natively; the in-memory index's
    `_prefix_terms` is the substitute for exactly this."""
    client = FakeClient()
    _index(_nl("X", "x.com"), client=client).search("fin")
    assert client.store["last_search"]["prefix"] == "true"


def test_browse_does_not_prefix_match():
    client = FakeClient()
    _index(_nl("X", "x.com"), client=client).search("popular newsletters")
    assert client.store["last_search"]["prefix"] == "false"


# --- query rewriting reaches this backend too ------------------------------


def _lexed(*newsletters: Newsletter, client: FakeClient) -> TypesenseCatalogIndex:
    return TypesenseCatalogIndex(
        Catalog(newsletters=list(newsletters)),
        client,
        "newsletters",
        lexicon=load_seed_lexicon(),
    )


def test_lexicon_expansion_reaches_the_typesense_query():
    """The whole point of doing the rewrite above the index: both backends get
    world knowledge from one implementation."""
    client = FakeClient()
    _lexed(_nl("X", "x.com"), client=client).search("maga")
    q = client.store["last_search"]["q"]
    assert q.startswith("maga ")
    assert "trump" in q
    assert "politics" in q


def test_a_category_hint_becomes_an_eval_tier_not_a_filter():
    """`_eval` boosts without hiding. A hint is a guess, so it must never
    remove results — `filter_by` stays region-only."""
    client = FakeClient()
    _lexed(_nl("X", "x.com"), client=client).search("jordans")
    params = client.store["last_search"]
    assert params["sort_by"] == (
        "_eval(category:=[`fashion`]):desc,_text_match:desc,rank_score:desc"
    )
    assert "filter_by" not in params


def test_a_lexicon_phrase_is_not_region_filtered():
    """The same region trap the in-memory path has: extract_region eats
    'america' unless the lexicon claims the phrase first."""
    client = FakeClient()
    _lexed(_nl("X", "x.com"), client=client).search("make america great again")
    params = client.store["last_search"]
    assert "filter_by" not in params
    assert "trump" in params["q"]


# --- hit mapping -----------------------------------------------------------


def test_search_maps_hits_back_to_catalog_newsletters():
    client = FakeClient()
    a, b = _nl("Alpha", "a.com"), _nl("Beta", "b.com")
    client.store["response"] = {
        "hits": [
            {"document": {"id": "a.com"}, "text_match": 100},
            {"document": {"id": "b.com"}, "text_match": 50},
        ]
    }
    hits = _index(a, b, client=client).search("news")
    assert [h.newsletter.name for h in hits] == ["Alpha", "Beta"]
    # Scores normalize to the top hit → 1.0 then 0.5.
    assert hits[0].score == pytest.approx(1.0)
    assert hits[1].score == pytest.approx(0.5)


def test_search_skips_stale_documents_not_in_catalog():
    """A doc still in Typesense but dropped from the catalog is skipped, not
    surfaced as a broken hit."""
    client = FakeClient()
    client.store["response"] = {
        "hits": [
            {"document": {"id": "gone.com"}, "text_match": 100},
            {"document": {"id": "a.com"}, "text_match": 90},
        ]
    }
    hits = _index(_nl("Alpha", "a.com"), client=client).search("news")
    assert [h.newsletter.id for h in hits] == ["a.com"]


def test_browse_hits_score_by_rank_score():
    client = FakeClient()
    client.store["response"] = {
        "hits": [{"document": {"id": "a.com", "rank_score": 0.42}}]
    }
    hits = _index(_nl("Alpha", "a.com"), client=client).search("popular newsletters")
    assert hits[0].score == pytest.approx(0.42)


def test_search_respects_limit_on_mapped_hits():
    client = FakeClient()
    nls = [_nl(f"N{i}", f"n{i}.com") for i in range(5)]
    client.store["response"] = {
        "hits": [{"document": {"id": f"n{i}.com"}, "text_match": 100 - i} for i in range(5)]
    }
    hits = _index(*nls, client=client).search("news", limit=3)
    assert len(hits) == 3


# --- opt-in live integration ------------------------------------------------


def _live_client():
    host = os.environ.get("TYPESENSE_TEST_HOST")
    if not host:
        return None
    import typesense

    return typesense.Client(
        {
            "nodes": [
                {
                    "host": host,
                    "port": os.environ.get("TYPESENSE_TEST_PORT", "8108"),
                    "protocol": os.environ.get("TYPESENSE_TEST_PROTOCOL", "http"),
                }
            ],
            "api_key": os.environ.get("TYPESENSE_TEST_API_KEY", ""),
            "connection_timeout_seconds": 3,
        }
    )


@pytest.mark.skipif(_live_client() is None, reason="set TYPESENSE_TEST_HOST for the live test")
def test_live_reindex_and_search_round_trip():
    client = _live_client()
    catalog = Catalog(
        newsletters=[
            _nl("Money Stuff", "money.example.com", author="Matt Levine", subscribers=500_000),
            _nl("Canada Tech", "canada.example.com", region="Canada", subscribers=1_000),
        ]
    )
    index = TypesenseCatalogIndex(catalog, client, "newsletters_test")
    try:
        assert index.reindex(recreate=True) == 2
        assert index.num_documents() == 2
        # Author search finds Matt Levine's newsletter.
        assert [h.newsletter.name for h in index.search("matt levine")] == ["Money Stuff"]
        # Region facet restricts results.
        canada = index.search("tech", region="Canada")
        assert [h.newsletter.id for h in canada] == ["canada.example.com"]
    finally:
        try:
            client.collections["newsletters_test"].delete()
        except Exception:
            pass
