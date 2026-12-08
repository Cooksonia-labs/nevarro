"""The /search entity endpoint: intent-aware resolution over the catalog entity
graph, returning typed results with their connections. Live search is off in tests
(config default), so this exercises the catalog-only path deterministically."""

import time

import jwt
from fastapi.testclient import TestClient

from app.config import get_settings
from app.main import app

settings = get_settings()
client = TestClient(app)


def _auth():
    token = jwt.encode(
        {"userId": "user-1", "iat": int(time.time())}, settings.jwt_secret, algorithm="HS256"
    )
    client.cookies.set(settings.session_cookie_name, token)


def test_search_requires_session():
    client.cookies.clear()
    assert client.get("/search", params={"q": "Ben Thompson"}).status_code == 401


def test_search_resolves_a_creator_with_their_publications():
    _auth()
    res = client.get("/search", params={"q": "Ben Thompson"})
    assert res.status_code == 200
    body = res.json()
    assert body["intent"] == "creator"  # two capitalised words → person
    creators = [r for r in body["results"] if r["type"] == "creator"]
    ben = next((c for c in creators if c["name"] == "Ben Thompson"), None)
    assert ben is not None, "creator entity should resolve from the catalog author"
    assert any(p["name"] == "Stratechery" for p in ben["publications"])
    # creator ranks above the publication for a person-intent query
    assert body["results"][0]["type"] == "creator"


def test_search_publication_carries_its_creator():
    _auth()
    res = client.get("/search", params={"q": "Stratechery"})
    assert res.status_code == 200
    body = res.json()
    pubs = [r for r in body["results"] if r["type"] == "publication"]
    strat = next((p for p in pubs if p["name"] == "Stratechery"), None)
    assert strat is not None
    assert strat["creator"] and strat["creator"]["name"] == "Ben Thompson"
    assert strat["domain"] == "stratechery.com"


def test_search_reports_intent_and_types():
    _auth()
    body = client.get("/search", params={"q": "ai"}).json()
    assert body["intent"] == "topic"
    assert all(r["type"] in ("creator", "publication") for r in body["results"])
