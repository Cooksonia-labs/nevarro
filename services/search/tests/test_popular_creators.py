"""GET /creators/popular — the no-query creator ranking behind Discover's top row.

Live search is off in tests (config default), so this is the catalog-only path.
"""

import time

import jwt
from fastapi.testclient import TestClient

from app.config import get_settings
from app.main import app

from app.catalog import Catalog, Newsletter
from app.entities import Creator
from app.entity_backfill import build_entity_graph


def _nl(name, domain, author="", subscribers=0):
    return Newsletter(
        name=name, domain=domain, signup_url=f"https://{domain}/", provider="substack",
        category="tech", description="", author=author, subscribers=subscribers,
    )


settings = get_settings()
client = TestClient(app)


def _auth():
    token = jwt.encode(
        {"userId": "user-1", "iat": int(time.time())}, settings.jwt_secret, algorithm="HS256"
    )
    client.cookies.set(settings.session_cookie_name, token)


# --- ranking over the graph ---

def test_creator_reach_sums_across_publications():
    graph = build_entity_graph(Catalog([
        _nl("One", "one.com", author="Ann", subscribers=100),
        _nl("Two", "two.com", author="Ann", subscribers=250),
    ]))
    assert graph.creator_reach("ann") == 350

def test_popular_creators_ranks_by_reach_and_drops_the_unlinked():
    graph = build_entity_graph(Catalog([
        _nl("Small", "small.com", author="Small Writer", subscribers=10),
        _nl("Big", "big.com", author="Big Writer", subscribers=5000),
        _nl("Mid", "mid.com", author="Mid Writer", subscribers=500),
    ]))
    # a creator the graph knows but nothing links to must not surface
    graph.add_creator(Creator(id="ghost", name="Ghost"))

    ranked = graph.popular_creators(limit=10)
    assert [c.id for c, _ in ranked] == ["big-writer", "mid-writer", "small-writer"]
    assert [reach for _, reach in ranked] == [5000, 500, 10]
    assert "ghost" not in {c.id for c, _ in ranked}

def test_popular_creators_respects_limit():
    graph = build_entity_graph(Catalog([
        _nl(f"N{i}", f"n{i}.com", author=f"Writer {i}", subscribers=i) for i in range(1, 10)
    ]))
    assert len(graph.popular_creators(limit=3)) == 3


# --- the endpoint ------------------------------------------------------------

def test_popular_creators_requires_a_session():
    client.cookies.clear()
    assert client.get("/creators/popular").status_code == 401


def test_popular_creators_returns_creators_with_no_query():
    _auth()
    res = client.get("/creators/popular", params={"limit": 12})
    assert res.status_code == 200
    body = res.json()
    assert body["query"] == ""
    assert body["intent"] == "popular"
    assert body["count"] == len(body["results"]) <= 12
    assert body["results"], "the seed catalog should yield popular creators"
    assert all(r["type"] == "creator" for r in body["results"])


def test_popular_creators_are_ordered_by_reach_and_subscribable():
    _auth()
    body = client.get("/creators/popular", params={"limit": 20}).json()
    scores = [r["score"] for r in body["results"]]
    assert scores == sorted(scores, reverse=True)
    # every card must offer something to subscribe to, or it is a dead end
    assert all(r["publications"] for r in body["results"])


def test_popular_creators_rejects_an_out_of_range_limit():
    _auth()
    assert client.get("/creators/popular", params={"limit": 0}).status_code == 422
    assert client.get("/creators/popular", params={"limit": 500}).status_code == 422
