import time

import jwt
from fastapi.testclient import TestClient

from app.config import get_settings
from app.db import get_subscription_store
from app.main import app
from app.subscriptions import InMemorySubscriptionStore

settings = get_settings()


def _client_with_store() -> tuple[TestClient, InMemorySubscriptionStore]:
    store = InMemorySubscriptionStore()
    app.dependency_overrides[get_subscription_store] = lambda: store
    client = TestClient(app)
    token = jwt.encode(
        {"userId": "user-1", "iat": int(time.time())}, settings.jwt_secret, algorithm="HS256"
    )
    client.cookies.set(settings.session_cookie_name, token)
    return client, store


def teardown_function() -> None:
    app.dependency_overrides.clear()


def test_subscribe_remembers_and_reflects_in_discover():
    client, _ = _client_with_store()

    # Initially not subscribed.
    res = client.get("/discover", params={"q": "react"})
    react = next(r for r in res.json()["results"] if r["id"] == "reactnewsletter.com")
    assert react["subscribed"] is False

    # Subscribe → remembered.
    sub = client.post("/subscribe", json={"newsletter_id": "reactnewsletter.com"})
    assert sub.status_code == 200
    body = sub.json()
    assert body["newsletter_id"] == "reactnewsletter.com"
    assert body["subscribed"] is True
    # Live signups are off in tests, so the honest default is the handoff.
    assert body["signupStatus"] == "signup_pending"
    assert body["signupUrl"]

    # Discover now reflects subscribed state (memory).
    res = client.get("/discover", params={"q": "react"})
    react = next(r for r in res.json()["results"] if r["id"] == "reactnewsletter.com")
    assert react["subscribed"] is True

    # Listed in /subscriptions, enriched with catalog details.
    subs = client.get("/subscriptions").json()
    assert any(s["id"] == "reactnewsletter.com" and s["name"] == "React Newsletter" for s in subs)


def test_unsubscribe_toggles_off():
    client, _ = _client_with_store()
    client.post("/subscribe", json={"newsletter_id": "reactnewsletter.com"})
    unsub = client.post("/unsubscribe", json={"newsletter_id": "reactnewsletter.com"})
    unsub_body = unsub.json()
    assert unsub_body["newsletter_id"] == "reactnewsletter.com"
    assert unsub_body["subscribed"] is False
    assert client.get("/subscriptions").json() == []


def test_subscribe_unknown_newsletter_without_metadata_404():
    # No catalog match, no live match and no web metadata → genuinely unknown.
    # (A custom domain is deliberately unattributable to a provider by
    # inspection, so it must still 404 rather than guess one.)
    client, _ = _client_with_store()
    res = client.post("/subscribe", json={"newsletter_id": "not-a-real.com"})
    assert res.status_code == 404


def test_subscribe_live_substack_result_without_metadata():
    # The bug this closes: /discover blends live Substack results in beside
    # catalog rows, NewsletterResult carries no `source`, so the client sends
    # only the id — exactly as for a catalog row. `by_id` misses and this used to
    # 404 before any signup was attempted, on the one provider that has a working
    # handler.
    client, _ = _client_with_store()

    res = client.post("/subscribe", json={"newsletter_id": "techtalksweekly.substack.com"})

    assert res.status_code == 200
    body = res.json()
    assert body["subscribed"] is True
    assert body["signupUrl"] == "https://techtalksweekly.substack.com/"

    # And it is a first-class subscription, with a name the Following list can render.
    subs = client.get("/subscriptions").json()
    assert any(s["id"] == "techtalksweekly.substack.com" and s["name"] for s in subs)


def test_subscribe_resolves_a_live_result_from_the_memo():
    # A live result on a custom domain can't be attributed from the domain alone,
    # but the leg that surfaced it remembered it moments earlier.
    from app.catalog import Newsletter
    from app.live_discovery import clear_cache, remember_domains

    clear_cache()
    remember_domains(
        [
            Newsletter(
                name="The Diff Live",
                domain="live-only-example.com",
                signup_url="https://live-only-example.com/",
                provider="substack",
                category="uncategorized",
                description="",
                source="live",
            )
        ]
    )
    client, _ = _client_with_store()

    res = client.post("/subscribe", json={"newsletter_id": "live-only-example.com"})

    assert res.status_code == 200
    assert res.json()["signupUrl"] == "https://live-only-example.com/"
    subs = client.get("/subscriptions").json()
    assert any(s["id"] == "live-only-example.com" for s in subs)
    clear_cache()


def test_subscribe_web_result_is_remembered_like_catalog():
    # A live web result (not in the catalog) subscribes by passing its metadata,
    # and is then a first-class subscription: listed in /subscriptions, with an
    # honest signup handoff to its own URL.
    client, _ = _client_with_store()
    res = client.post(
        "/subscribe",
        json={
            "newsletter_id": "newthing.substack.com",
            "name": "New Thing",
            "domain": "newthing.substack.com",
            "url": "https://newthing.substack.com/",
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["subscribed"] is True
    assert body["signupStatus"] == "signup_pending"
    assert body["signupUrl"] == "https://newthing.substack.com/"

    subs = client.get("/subscriptions").json()
    web = next(s for s in subs if s["id"] == "newthing.substack.com")
    assert web["name"] == "New Thing"
    assert web["category"] == "From the web"
    assert web["signupUrl"] == "https://newthing.substack.com/"

    # And it can be toggled back off like any other subscription.
    client.post("/unsubscribe", json={"newsletter_id": "newthing.substack.com"})
    assert client.get("/subscriptions").json() == []


def test_discover_exposes_paid_plans():
    # A flagged paid newsletter carries paid=True + its plan options; a free one
    # is paid=False with no plans.
    client, _ = _client_with_store()
    results = client.get("/discover", params={"q": "stratechery"}).json()["results"]
    paid = next(r for r in results if r["id"] == "stratechery.com")
    assert paid["paid"] is True
    assert len(paid["plans"]) >= 1
    plan = paid["plans"][0]
    assert plan["priceCents"] > 0 and plan["period"] and plan["url"]

    free = client.get("/discover", params={"q": "react"}).json()["results"]
    react = next(r for r in free if r["id"] == "reactnewsletter.com")
    assert react["paid"] is False
    assert react["plans"] == []


def test_subscribe_records_paid_plan_price():
    # Subscribing via the portal records the chosen plan's price (the cost
    # tracker); /subscriptions reports it back.
    client, _ = _client_with_store()
    res = client.post(
        "/subscribe",
        json={"newsletter_id": "stratechery.com", "price_cents": 1500, "period": "month"},
    )
    assert res.status_code == 200
    s = next(x for x in client.get("/subscriptions").json() if x["id"] == "stratechery.com")
    assert s["priceCents"] == 1500
    assert s["period"] == "month"


def test_subscribe_requires_session():
    app.dependency_overrides[get_subscription_store] = lambda: InMemorySubscriptionStore()
    anon = TestClient(app)
    assert anon.post("/subscribe", json={"newsletter_id": "reactnewsletter.com"}).status_code == 401
    app.dependency_overrides.clear()


def test_memory_is_per_user():
    store = InMemorySubscriptionStore()
    store.subscribe("alice", "thediff.co")
    assert store.subscribed_ids("alice") == {"thediff.co"}
    assert store.subscribed_ids("bob") == set()


class _RecordingCursor:
    """Fake cursor for the Postgres store: records executes, serves one
    programmed fetchall (the backfill's SELECT of web-source names)."""

    def __init__(self, select_rows):
        self.select_rows = select_rows
        self.executed = []

    def execute(self, sql, params=None):
        self.executed.append((sql, params))

    def fetchall(self):
        return self.select_rows


class _RecordingConn:
    def __init__(self, select_rows):
        self.cursor = _RecordingCursor(select_rows)

    def run(self, fn):
        return fn(self.cursor)


def test_pg_store_backfills_dirty_web_names_at_startup():
    from app.subscriptions import PostgresSubscriptionStore

    conn = _RecordingConn(
        [
            ("user-1", "uwaterloo.ca", "| Waterloo Data and Artificial Intelligence Institute"),
            ("user-1", "thediff.co", "The Diff"),
        ]
    )
    PostgresSubscriptionStore(conn)

    updates = [
        (sql, params)
        for sql, params in conn.cursor.executed
        if sql.lstrip().upper().startswith("UPDATE")
    ]
    assert len(updates) == 1
    _, params = updates[0]
    assert params == (
        "Waterloo Data and Artificial Intelligence Institute",
        "user-1",
        "uwaterloo.ca",
    )


def test_subscribe_sanitizes_web_result_names_on_write():
    # Scraped <title> chrome ("​ | Site Name", "A | B") must never reach the
    # Following list — sanitize at the write boundary, whatever the client sends.
    client, store = _client_with_store()
    res = client.post(
        "/subscribe",
        json={
            "newsletter_id": "uwaterloo.ca",
            "name": "| Waterloo Data and Artificial Intelligence Institute",
            "domain": "uwaterloo.ca",
            "url": "https://uwaterloo.ca/artificial-intelligence-institute/newsletter",
        },
    )
    assert res.status_code == 200

    subs = client.get("/subscriptions").json()
    web = next(s for s in subs if s["id"] == "uwaterloo.ca")
    assert web["name"] == "Waterloo Data and Artificial Intelligence Institute"
    # The stored row is clean too, not just the response.
    entry = next(e for e in store.subscribed_entries("user-1"))
    assert entry.name == "Waterloo Data and Artificial Intelligence Institute"
