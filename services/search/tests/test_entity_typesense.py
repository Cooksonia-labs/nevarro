"""Typesense entity index: collection schemas, documents, and reindex + search
against a fake Typesense client (per-collection responses)."""

from app.entities import Creator, EntityGraph, EntityType, Publication
from app.entity_index import (
    TypesenseEntityIndex,
    content_collection_schema,
    creator_document,
    entities_collection_schema,
    publication_document,
    publications_collection_schema,
)
from app.intent import Intent


def test_schemas_shapes():
    ent = entities_collection_schema("entities")
    assert ent["default_sorting_field"] == "rank_score"
    names = {f["name"] for f in ent["fields"]}
    assert {"name", "aliases", "description", "topics", "rank_score"} <= names
    pub = publications_collection_schema("publications")
    assert {"title", "creator_name", "subscribers", "rank_score"} <= {f["name"] for f in pub["fields"]}
    # content collection is declared (for later increments) with an optional embedding
    content = content_collection_schema("content", embed_dimensions=256)
    emb = next(f for f in content["fields"] if f["name"] == "embedding")
    assert emb["num_dim"] == 256 and emb["optional"] is True


def test_documents_key_on_id():
    c = Creator(id="codie-sanchez", name="Codie Sanchez", topics=("business",))
    assert creator_document(c, 1500.0)["id"] == "codie-sanchez"
    assert creator_document(c, 1500.0)["rank_score"] == 1500.0
    p = Publication(id="contrarian.com", title="Contrarian Thinking", domain="contrarian.com",
                    subscribers=1000)
    doc = publication_document(p)
    assert doc["id"] == "contrarian.com" and doc["rank_score"] == 1000.0


# --- fake Typesense client with per-collection responses ---------------------

class _FakeDocuments:
    def __init__(self, store, name):
        self._store = store
        self._name = name

    def import_(self, docs, opts):
        self._store.setdefault("imported", {})[self._name] = list(docs)
        return [{"success": True} for _ in docs]

    def search(self, params):
        return self._store.get("responses", {}).get(self._name, {"hits": []})


class _FakeCollection:
    def __init__(self, store, name):
        self.documents = _FakeDocuments(store, name)

    def delete(self):
        pass

    def retrieve(self):
        return {"num_documents": 0}


class _FakeCollections:
    def __init__(self, store):
        self._store = store

    def create(self, schema):
        self._store.setdefault("created", []).append(schema["name"])

    def __getitem__(self, name):
        return _FakeCollection(self._store, name)


class FakeClient:
    def __init__(self):
        self.store = {}
        self.collections = _FakeCollections(self.store)


def _graph():
    g = EntityGraph()
    g.add_creator(Creator(id="codie-sanchez", name="Codie Sanchez", topics=("business",)))
    g.add_publication(Publication(id="contrarian.com", title="Contrarian Thinking",
                                  creator_id="codie-sanchez", creator_name="Codie Sanchez",
                                  domain="contrarian.com", subscribers=1000))
    return g


def _index(client):
    return TypesenseEntityIndex(_graph(), client, entities="entities", publications="publications")


def test_reindex_imports_into_both_collections():
    client = FakeClient()
    count = _index(client).reindex()
    assert count == 2  # one creator + one publication
    assert set(client.store["imported"]) == {"entities", "publications"}
    # creator rank_score = reach of their publications (1000 subscribers)
    assert client.store["imported"]["entities"][0]["rank_score"] == 1000.0


def test_search_merges_collections_and_maps_to_graph():
    client = FakeClient()
    idx = _index(client)
    client.store["responses"] = {
        "entities": {"hits": [{"document": {"id": "codie-sanchez"}, "text_match": 100}]},
        "publications": {"hits": [{"document": {"id": "contrarian.com"}, "text_match": 90}]},
    }
    hits = idx.search("codie", intent=Intent.CREATOR)
    kinds = [h.entity_type for h in hits]
    assert EntityType.CREATOR in kinds and EntityType.PUBLICATION in kinds
    # creator-intent boost puts the creator first
    assert hits[0].entity_type == EntityType.CREATOR
    assert hits[0].entity.name == "Codie Sanchez"


def test_search_skips_hits_not_in_graph():
    client = FakeClient()
    idx = _index(client)
    client.store["responses"] = {
        "entities": {"hits": [{"document": {"id": "ghost-id"}, "text_match": 100}]},
        "publications": {"hits": []},
    }
    assert idx.search("whatever") == []  # stale id not in graph → dropped
