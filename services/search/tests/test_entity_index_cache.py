"""The per-query entity index is built once, not once per request.

`live_entity_graph` already cached the upstream payload, but everything
downstream of it was rebuilt every time: a deep merge of the catalog graph, a
BM25 model over the whole corpus, and — with SEMANTIC_ENABLED on, as it is in
production — an embedding pass over every entity. A debounced search box sends
the same settled query more than once, and each one paid for all of it.
"""

import time

import jwt
import pytest
from fastapi.testclient import TestClient

from app.config import get_settings
from app.db import get_subscription_store
from app.entities import Creator, EntityGraph, Publication
from app.main import app, clear_entity_index_cache
from app.subscriptions import InMemorySubscriptionStore

settings = get_settings()


@pytest.fixture
def client() -> TestClient:
    clear_entity_index_cache()
    app.dependency_overrides[get_subscription_store] = lambda: InMemorySubscriptionStore()
    c = TestClient(app)
    token = jwt.encode(
        {"userId": "user-1", "iat": int(time.time())}, settings.jwt_secret, algorithm="HS256"
    )
    c.cookies.set(settings.session_cookie_name, token)
    yield c
    app.dependency_overrides.clear()
    clear_entity_index_cache()


def _live_graph() -> EntityGraph:
    g = EntityGraph()
    g.add_creator(Creator(id="codie-sanchez", name="Codie Sanchez", description="business"))
    g.add_publication(
        Publication(
            id="contrarian.com",
            title="Contrarian Thinking",
            creator_id="codie-sanchez",
            creator_name="Codie Sanchez",
            domain="contrarian.com",
            description="business ideas",
        )
    )
    return g


@pytest.fixture
def counting_index(monkeypatch):
    """Counts every EntitySearchIndex construction on the request path."""
    from app import main as main_module

    built: list[int] = []
    real = main_module.EntitySearchIndex

    def spy(*args, **kwargs):
        built.append(1)
        return real(*args, **kwargs)

    monkeypatch.setattr("app.main.settings.live_search_enabled", True)
    # No DATABASE_URL on the test path, so save_graph is skipped rather than
    # reaching for a connection that does not exist.
    monkeypatch.setattr("app.main.settings.database_url", None)
    monkeypatch.setattr("app.main.live_entity_graph", lambda q, **kw: _live_graph())
    monkeypatch.setattr("app.main.EntitySearchIndex", spy)
    return built


def test_a_repeated_query_reuses_the_index(client, counting_index):
    assert client.get("/search", params={"q": "codie sanchez"}).status_code == 200
    assert counting_index == [1], "expected one build for the first request"

    assert client.get("/search", params={"q": "codie sanchez"}).status_code == 200
    assert counting_index == [1], "the second identical query rebuilt the index"


def test_the_cache_key_is_the_query_not_the_process(client, counting_index):
    """A different query must still get its own index — this is a cache, not a
    single slot that the last query wins."""
    client.get("/search", params={"q": "codie sanchez"})
    client.get("/search", params={"q": "something else entirely"})
    assert len(counting_index) == 2

    # ...and both are still warm.
    client.get("/search", params={"q": "codie sanchez"})
    client.get("/search", params={"q": "something else entirely"})
    assert len(counting_index) == 2


def test_the_key_ignores_case_and_surrounding_space(client, counting_index):
    """The debounced box sends what was typed; "Codie Sanchez " and
    "codie sanchez" are the same search and must not build two indexes."""
    client.get("/search", params={"q": "codie sanchez"})
    client.get("/search", params={"q": "  Codie Sanchez  "})
    assert counting_index == [1]


def test_a_repeated_query_still_returns_the_same_results(client, counting_index):
    """Reuse must not mean a second caller gets less than the first."""
    first = client.get("/search", params={"q": "codie sanchez"}).json()
    second = client.get("/search", params={"q": "codie sanchez"}).json()
    assert first["count"] == second["count"] > 0
    assert [r["id"] for r in first["results"]] == [r["id"] for r in second["results"]]


def test_nothing_is_cached_when_live_search_is_off(client, monkeypatch):
    """With the live leg off the static catalog index is served directly, so
    there is nothing per-query to cache and no entry should accumulate."""
    from app import main as main_module

    monkeypatch.setattr("app.main.settings.live_search_enabled", False)
    client.get("/search", params={"q": "codie sanchez"})
    assert main_module._entity_index_cache == {}
