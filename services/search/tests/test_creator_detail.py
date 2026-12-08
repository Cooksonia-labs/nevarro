"""GET /creators/{id} — one creator, by id, for the creator page.

Live search is off in tests (config default), so this is the catalog-only path.
"""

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


def _some_creator_id() -> str:
    """A creator the seed catalog actually has, so the test is not pinned to a name."""
    _auth()
    body = client.get("/creators/popular", params={"limit": 1}).json()
    assert body["results"], "the seed catalog should yield popular creators"
    return body["results"][0]["id"]


def test_creator_detail_requires_a_session():
    client.cookies.clear()
    assert client.get("/creators/anyone").status_code == 401


def test_creator_detail_returns_the_full_entity():
    creator_id = _some_creator_id()
    res = client.get(f"/creators/{creator_id}")
    assert res.status_code == 200
    body = res.json()
    assert body["id"] == creator_id
    assert body["type"] == "creator"
    assert body["name"]
    # The fields the page exists to show. They are frequently empty for a
    # catalog-only creator — the point here is that the keys are on the wire,
    # not that this particular creator has a bio.
    for key in ("description", "website", "social", "publications", "related", "content", "topics"):
        assert key in body


def test_creator_detail_carries_their_publications():
    creator_id = _some_creator_id()
    body = client.get(f"/creators/{creator_id}").json()
    # `/creators/popular` drops creators with nothing linked, so the one we
    # picked must have at least one publication here too.
    assert body["publications"], "a creator page with nothing to subscribe to is a dead end"
    for pub in body["publications"]:
        assert pub["domain"]
        assert pub["name"]


def test_unknown_creator_is_a_404():
    _auth()
    res = client.get("/creators/nobody-by-that-name")
    assert res.status_code == 404
    assert res.json()["detail"] == "Unknown creator"


def test_popular_is_not_swallowed_by_the_id_route():
    """`/creators/popular` is registered first on purpose.

    Declared the other way round, "popular" binds to `creator_id`, the row that
    opens Discover 404s as an unknown creator, and the only symptom is an empty
    top row — so this asserts the ordering rather than trusting it.
    """
    _auth()
    assert client.get("/creators/popular").status_code == 200


def test_detail_matches_what_the_row_already_returned():
    """One builder, two entry points — the page must not disagree with the card."""
    _auth()
    row = client.get("/creators/popular", params={"limit": 1}).json()["results"][0]
    detail = client.get(f"/creators/{row['id']}").json()
    assert detail["name"] == row["name"]
    assert detail["description"] == row["description"]
    assert [p["domain"] for p in detail["publications"]] == [
        p["domain"] for p in row["publications"]
    ]
