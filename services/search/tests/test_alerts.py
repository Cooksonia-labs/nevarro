import time

import jwt
from fastapi.testclient import TestClient

from app.alerts import InMemoryAlertStore
from app.config import get_settings
from app.db import get_alert_store, get_subscription_store
from app.main import app
from app.subscriptions import InMemorySubscriptionStore

settings = get_settings()


def _client() -> tuple[TestClient, InMemoryAlertStore, InMemorySubscriptionStore]:
    alerts = InMemoryAlertStore()
    subs = InMemorySubscriptionStore()
    app.dependency_overrides[get_alert_store] = lambda: alerts
    app.dependency_overrides[get_subscription_store] = lambda: subs
    client = TestClient(app)
    token = jwt.encode(
        {"userId": "user-1", "iat": int(time.time())}, settings.jwt_secret, algorithm="HS256"
    )
    client.cookies.set(settings.session_cookie_name, token)
    return client, alerts, subs


def teardown_function() -> None:
    app.dependency_overrides.clear()


def test_create_alert_with_match_drops_a_notification():
    client, _, _ = _client()

    res = client.post("/alerts", json={"query": "finance"})
    assert res.status_code == 200
    follow = res.json()
    assert follow["query"] == "finance"
    assert follow["region"] is None

    notifs = client.get("/notifications").json()
    assert notifs["unreadCount"] == 1
    top = notifs["notifications"][0]
    assert "finance" in top["title"]
    # A real match links a newsletter id and isn't the "no match yet" copy.
    assert top["newsletterId"]
    assert "notified when one appears" not in top["body"]


def test_alert_without_match_still_confirms():
    client, _, _ = _client()
    # No catalog newsletter matches this nonsense query in a real region.
    res = client.post("/alerts", json={"query": "zzqqnomatch", "region": "India"})
    assert res.status_code == 200

    notifs = client.get("/notifications").json()
    assert notifs["unreadCount"] == 1
    top = notifs["notifications"][0]
    assert "Alert set" in top["title"]
    assert top["newsletterId"] is None


def test_list_and_delete_follows():
    client, _, _ = _client()
    a = client.post("/alerts", json={"query": "ai", "region": "Global"}).json()
    client.post("/alerts", json={"query": "crypto"})

    follows = client.get("/alerts").json()
    assert {f["query"] for f in follows} == {"ai", "crypto"}

    client.delete(f"/alerts/{a['id']}")
    follows = client.get("/alerts").json()
    assert [f["query"] for f in follows] == ["crypto"]


def test_mark_notifications_read():
    client, _, _ = _client()
    client.post("/alerts", json={"query": "finance"})
    client.post("/alerts", json={"query": "design"})
    assert client.get("/notifications").json()["unreadCount"] == 2

    client.post("/notifications/read", json={})  # mark all
    assert client.get("/notifications").json()["unreadCount"] == 0


def test_alerts_require_a_session():
    app.dependency_overrides[get_alert_store] = lambda: InMemoryAlertStore()
    client = TestClient(app)  # no cookie
    assert client.get("/notifications").status_code == 401
    assert client.post("/alerts", json={"query": "ai"}).status_code == 401
