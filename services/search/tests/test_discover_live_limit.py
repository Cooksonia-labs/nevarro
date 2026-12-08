"""How many rows `/discover` asks the live leg for — which is not the same
question as how many rows it returns, and used to be the same number.

The client sends `limit=200` as a page size. That number reached `live_search`,
where `limit` is a *stopping condition* for the upstream walk and the left-hand
side of the cache-reuse test. At 200 neither reuse branch could ever be true, so
the 600s cache was unreachable on the authed route and every keystroke re-walked
Substack from page one. These tests pin both halves: the cap `/discover` now
asks for, and the reuse boundary that makes the cap matter.
"""

import time

import jwt
from fastapi.testclient import TestClient

from app.config import get_settings
from app.db import get_subscription_store
from app.live_discovery import clear_cache, live_search
from app.main import DISCOVER_LIVE_BLEND_LIMIT, PUBLIC_DISCOVER_MAX_RESULTS, app
from app.subscriptions import InMemorySubscriptionStore

settings = get_settings()


def _client() -> TestClient:
    app.dependency_overrides[get_subscription_store] = lambda: InMemorySubscriptionStore()
    client = TestClient(app)
    token = jwt.encode(
        {"userId": "user-1", "iat": int(time.time())}, settings.jwt_secret, algorithm="HS256"
    )
    client.cookies.set(settings.session_cookie_name, token)
    return client


def teardown_function() -> None:
    app.dependency_overrides.clear()


def _deep_feed(per_page: int = 20):
    """A feed that never runs out: every page is full and always has a cursor.

    This is the ordinary case for any query with real upstream coverage, and the
    one where the limit choice decides whether the cache is usable at all.
    """
    pages: list[int] = [0]

    def fetch(url: str) -> dict:
        page = pages[0]
        pages[0] += 1
        start = page * per_page
        return {
            "items": [
                {
                    "type": "post",
                    "publication": {
                        "id": i,
                        "subdomain": f"pub{i}",
                        "name": f"Pub {i}",
                    },
                }
                for i in range(start, start + per_page)
            ],
            "nextCursor": f"CUR{page + 1}",
        }

    return fetch


# --- the cap the route asks for ----------------------------------------------


def test_discover_asks_the_live_leg_for_the_blend_limit_not_the_page_size(monkeypatch):
    """A 200-row page size must not become a 200-row upstream stopping condition.

    This is the regression that made the live cache unreachable. Asserted on the
    argument rather than on elapsed time, so it holds without a network or a clock.
    """
    asked: list[int] = []

    def spy(query, *, limit, max_pages, **kw):
        asked.append(limit)
        return [], "ok"

    monkeypatch.setattr("app.main.settings.live_search_enabled", True)
    monkeypatch.setattr("app.main.live_search", spy)

    res = _client().get("/discover", params={"q": "finance", "limit": 200})

    assert res.status_code == 200
    assert asked == [DISCOVER_LIVE_BLEND_LIMIT]
    assert asked != [200], "the client's page size reached the upstream walk"


def test_discover_still_returns_up_to_the_callers_limit(monkeypatch):
    """Capping the live *ask* must not cap the *response*.

    `blend()` is still given the caller's limit, and local hits lead it — so a
    smaller live ask shortens the live tail and can never drop a catalog row.
    """
    captured: list[int] = []

    def spy_blend(local, live, limit):
        captured.append(limit)
        return local

    monkeypatch.setattr("app.main.settings.live_search_enabled", True)
    monkeypatch.setattr("app.main.live_search", lambda q, **kw: ([], "ok"))
    monkeypatch.setattr("app.main.blend_live", spy_blend)

    res = _client().get("/discover", params={"q": "finance", "limit": 200})

    assert res.status_code == 200
    assert captured == [200], "the blend was given the live ask instead of the page size"


def test_region_browsing_still_skips_the_live_leg_entirely(monkeypatch):
    """Live results carry no region tag, so a region facet must not blend them."""
    called: list[int] = []

    def spy(query, **kw):
        called.append(1)
        return [], "ok"

    monkeypatch.setattr("app.main.settings.live_search_enabled", True)
    monkeypatch.setattr("app.main.live_search", spy)

    res = _client().get("/discover", params={"q": "finance", "region": "US"})

    assert res.status_code == 200
    assert called == []


def test_public_discover_keeps_its_own_cap(monkeypatch):
    """The landing demo was already capped; this change must not move it."""
    asked: list[int] = []

    def spy(query, *, limit, max_pages, **kw):
        asked.append(limit)
        return [], "ok"

    monkeypatch.setattr("app.main.settings.live_search_enabled", True)
    monkeypatch.setattr("app.main.live_search", spy)

    res = TestClient(app).get("/discover/public", params={"q": "finance", "limit": 100})

    assert res.status_code == 200
    assert asked == [PUBLIC_DISCOVER_MAX_RESULTS]


# --- why the cap matters: the cache-reuse boundary ----------------------------


def test_a_deep_feed_is_reusable_at_the_blend_limit():
    """At the blend limit the walk stops early and the cache answers the repeat.

    This is the whole point of the cap: `live_search` reuses a cached entry when
    `complete or len(data) >= limit`. A deep feed is never `complete`, so reuse
    rests entirely on that second clause being reachable.
    """
    clear_cache()
    fetch = _deep_feed()

    first, status = live_search(
        "finance", limit=DISCOVER_LIVE_BLEND_LIMIT, max_pages=15, fetch=fetch
    )
    assert status == "ok"
    assert len(first) == DISCOVER_LIVE_BLEND_LIMIT

    # A second identical call must not touch the upstream at all.
    probe: list[int] = []

    def counting_fetch(url: str) -> dict:
        probe.append(1)
        return fetch(url)

    again, again_status = live_search(
        "finance", limit=DISCOVER_LIVE_BLEND_LIMIT, max_pages=15, fetch=counting_fetch
    )
    assert again_status == "ok"
    assert [n.domain for n in again] == [n.domain for n in first]
    assert probe == [], "the repeat query re-walked the feed instead of reusing the cache"


def test_a_deep_feed_is_never_reusable_at_a_page_size():
    """The bug, pinned: at 200 the cached entry can never satisfy the reuse test.

    Both branches are unreachable — a deep feed is not `complete`, and a walk
    bounded by `max_pages` (or by the wall-clock budget in production) never
    reaches 200 rows. So the entry is written and then ignored, forever.
    """
    clear_cache()
    fetch = _deep_feed()

    first, _ = live_search("finance", limit=200, max_pages=5, fetch=fetch)
    assert len(first) == 100, "5 pages x 20 — short of the 200 the reuse test compares against"

    probe: list[int] = []

    def counting_fetch(url: str) -> dict:
        probe.append(1)
        return fetch(url)

    live_search("finance", limit=200, max_pages=5, fetch=counting_fetch)
    assert probe, "expected the documented re-walk; the reuse rule must have changed"
