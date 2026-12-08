"""Per-stage request timings, and that they actually reach /health.

The value of this module is entirely in the breakdown, so the tests that matter
are the ones asserting a stage is *present and attributed* — a total alone was
already obtainable with curl.
"""

import time

import jwt
from fastapi.testclient import TestClient

from app.config import get_settings
from app.db import get_subscription_store
from app.latency import LATENCY, StageLatencies, _percentile, measure
from app.main import app
from app.subscriptions import InMemorySubscriptionStore

settings = get_settings()


def setup_function() -> None:
    LATENCY.reset()


def teardown_function() -> None:
    app.dependency_overrides.clear()
    LATENCY.reset()


def _client() -> TestClient:
    app.dependency_overrides[get_subscription_store] = lambda: InMemorySubscriptionStore()
    client = TestClient(app)
    token = jwt.encode(
        {"userId": "user-1", "iat": int(time.time())}, settings.jwt_secret, algorithm="HS256"
    )
    client.cookies.set(settings.session_cookie_name, token)
    return client


# --- the statistic ------------------------------------------------------------


def test_percentile_is_nearest_rank_over_real_samples():
    ordered = [float(n) for n in range(1, 101)]  # 1..100
    assert _percentile(ordered, 50) == 50.0
    assert _percentile(ordered, 95) == 95.0
    # Every answer is a value that was actually observed, never an interpolation.
    assert _percentile([1.0, 9.0], 50) == 1.0
    assert _percentile([1.0, 9.0], 95) == 9.0


def test_percentile_of_nothing_is_zero_not_an_error():
    assert _percentile([], 50) == 0.0


def test_a_single_sample_is_its_own_p50_and_p95():
    """The rank must clamp into range rather than index past the end."""
    stats = StageLatencies()
    stats.record("solo", 7.0)
    assert stats.snapshot()["solo"] == {"n": 1, "p50": 7.0, "p95": 7.0}


# --- the window ---------------------------------------------------------------


def test_the_window_is_bounded_and_keeps_the_most_recent():
    """A long-lived process must not accumulate a sample per request forever."""
    stats = StageLatencies(window=4)
    for ms in [100.0, 100.0, 100.0, 100.0, 1.0, 1.0, 1.0, 1.0]:
        stats.record("stage", ms)
    snap = stats.snapshot()["stage"]
    assert snap["n"] == 4, "the window did not bound the series"
    assert snap["p95"] == 1.0, "the window kept the oldest samples instead of the newest"


def test_a_stage_nobody_called_is_absent_rather_than_zero():
    """Zero reads as 'instant'; absent reads as 'never ran'. They differ."""
    stats = StageLatencies()
    stats.record("ran", 5.0)
    assert set(stats.snapshot()) == {"ran"}


# --- the timer ----------------------------------------------------------------


def test_measure_records_the_block_it_wrapped():
    stats = StageLatencies()
    with measure("slow", stats) as m:
        time.sleep(0.02)
    assert m.ms >= 15.0, f"expected ~20ms, measured {m.ms}"
    assert stats.snapshot()["slow"]["n"] == 1


def test_measure_records_even_when_the_block_raises():
    """A stage that blew up still consumed the wall clock the caller waited.

    Dropping those samples would make a failing dependency read as a fast one —
    exactly backwards for the thing this instrumentation exists to diagnose.
    """
    stats = StageLatencies()
    try:
        with measure("boom", stats):
            raise RuntimeError("upstream died")
    except RuntimeError:
        pass
    assert stats.snapshot()["boom"]["n"] == 1, "a raising stage was not recorded"


# --- the wiring (the part that would otherwise silently do nothing) -----------


def test_health_carries_the_stage_breakdown_after_a_search():
    """The end-to-end gate: timing code that no endpoint calls is decoration."""
    client = _client()
    assert client.get("/health").json()["latency_ms"] == {}, "stale samples leaked in"

    assert client.get("/discover", params={"q": "react"}).status_code == 200

    stages = client.get("/health").json()["latency_ms"]
    assert "discover.total" in stages
    # The breakdown is the point — a bare total is what curl already gave us.
    assert {"discover.catalog", "discover.subscribed", "discover.serialize"} <= set(stages)
    assert stages["discover.total"]["n"] == 1
    for stage in stages.values():
        assert stage["p50"] >= 0.0 and stage["p95"] >= stage["p50"]


def test_the_live_stage_is_absent_when_browsing_a_region():
    """Region browsing skips the live leg, so it must not report a 0ms live stage."""
    client = _client()
    assert client.get("/discover", params={"q": "react", "region": "US"}).status_code == 200
    assert "discover.live" not in client.get("/health").json()["latency_ms"]


def test_entity_search_reports_its_own_stages():
    client = _client()
    assert client.get("/search", params={"q": "react"}).status_code == 200
    stages = client.get("/health").json()["latency_ms"]
    assert {"search.total", "search.graph", "search.rank", "search.expand"} <= set(stages)
