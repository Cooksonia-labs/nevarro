import time

import jwt
from fastapi.testclient import TestClient

from app.config import get_settings
from app.main import app

settings = get_settings()
client = TestClient(app)


def _session_cookie() -> dict:
    token = jwt.encode(
        {"userId": "user-1", "iat": int(time.time())}, settings.jwt_secret, algorithm="HS256"
    )
    return {settings.session_cookie_name: token}


def test_health_open():
    res = client.get("/health")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ok"
    assert body["catalog_size"] >= 20


def test_discover_requires_session():
    assert client.get("/discover", params={"q": "react"}).status_code == 401


def test_discover_returns_ranked_results():
    for name, value in _session_cookie().items():
        client.cookies.set(name, value)
    res = client.get("/discover", params={"q": "react"})
    assert res.status_code == 200
    body = res.json()
    assert body["query"] == "react"
    assert body["count"] >= 1
    assert body["results"][0]["name"] == "React Newsletter"
    # Scores are sorted descending.
    scores = [r["score"] for r in body["results"]]
    assert scores == sorted(scores, reverse=True)
