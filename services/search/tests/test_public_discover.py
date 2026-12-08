"""The anonymous /discover/public endpoint behind the landing-page demo."""

from fastapi.testclient import TestClient

from app.main import PUBLIC_DISCOVER_MAX_RESULTS, _public_limiter, app
from app.ratelimit import FixedWindowLimiter

client = TestClient(app)


def setup_function() -> None:
    _public_limiter.reset()


def test_public_discover_needs_no_session():
    res = client.get("/discover/public", params={"q": "react"})
    assert res.status_code == 200
    body = res.json()
    assert body["query"] == "react"
    assert body["count"] >= 1
    assert body["results"][0]["name"] == "React Newsletter"


def test_public_discover_never_reports_subscribed():
    res = client.get("/discover/public", params={"q": "react"})
    assert all(r["subscribed"] is False for r in res.json()["results"])


def test_public_discover_caps_result_count():
    res = client.get("/discover/public", params={"q": "newsletter", "limit": 100})
    assert res.status_code == 200
    assert len(res.json()["results"]) <= PUBLIC_DISCOVER_MAX_RESULTS


def test_public_discover_reports_live_status_on_the_wire():
    """The status has to survive all the way to the response body.

    Without this the UI cannot tell an empty list caused by a failed live leg
    from a genuine no-match, and the landing page renders "no newsletters
    match" for a query it never actually managed to search.
    """
    res = client.get("/discover/public", params={"q": "react"})
    assert res.status_code == 200
    # Live search is off in tests (config default), so nothing was attempted and
    # nothing is missing — the field is present and honest rather than absent.
    assert res.json()["liveStatus"] == "ok"


def test_public_discover_rate_limits_per_ip():
    for _ in range(_public_limiter.limit):
        assert client.get("/discover/public", params={"q": "react"}).status_code == 200
    res = client.get("/discover/public", params={"q": "react"})
    assert res.status_code == 429


def test_public_discover_ignores_a_forged_forwarded_for():
    """A spoofed X-Forwarded-For must not mint a fresh rate-limit bucket.

    Each hop appends, so behind one trusted proxy the real client is the last
    entry and everything before it is caller-written. Keying on the first entry
    — as this did — meant varying one header bought an unlimited quota.
    """
    for i in range(_public_limiter.limit):
        res = client.get(
            "/discover/public",
            params={"q": "react"},
            headers={"x-forwarded-for": f"9.9.9.{i}, 203.0.113.7"},
        )
        assert res.status_code == 200

    res = client.get(
        "/discover/public",
        params={"q": "react"},
        headers={"x-forwarded-for": "9.9.9.250, 203.0.113.7"},
    )
    assert res.status_code == 429


def test_client_ip_reads_the_trusted_hop():
    from app.main import _client_ip

    class _Req:
        def __init__(self, xff: str | None) -> None:
            self.headers = {"x-forwarded-for": xff} if xff else {}
            self.client = type("C", (), {"host": "10.0.0.5"})()

    # The edge appended 203.0.113.7; everything left of it is untrusted.
    assert _client_ip(_Req("6.6.6.6, 203.0.113.7")) == "203.0.113.7"
    # A caller who forged nothing arrives as a single entry.
    assert _client_ip(_Req("203.0.113.7")) == "203.0.113.7"
    # No header at all (direct hit, local dev) falls back to the peer.
    assert _client_ip(_Req(None)) == "10.0.0.5"


def test_fixed_window_limiter_resets_after_window():
    limiter = FixedWindowLimiter(limit=2, window_seconds=60.0)
    assert limiter.allow("ip", now=0.0)
    assert limiter.allow("ip", now=1.0)
    assert not limiter.allow("ip", now=2.0)
    # A new window opens once the old one expires.
    assert limiter.allow("ip", now=61.0)


def test_fixed_window_limiter_isolates_keys():
    limiter = FixedWindowLimiter(limit=1, window_seconds=60.0)
    assert limiter.allow("a", now=0.0)
    assert not limiter.allow("a", now=1.0)
    assert limiter.allow("b", now=1.0)


# --- the discovery-signal wiring ----------------------------------------------


def test_public_search_records_only_when_the_live_leg_completed():
    """A zero is evidence of a coverage gap only if we actually finished looking.

    `unavailable` means the live leg timed out or errored; `degraded` means it
    stopped partway. Recording either as a gap would send the crawler after
    topics that are not missing — the exact confusion #388 built `liveStatus` to
    prevent.
    """
    from app.main import _record_public_search

    recorded: list[tuple[str, int]] = []

    class _Spy:
        def record_search(self, query: str, result_count: int) -> None:
            recorded.append((query, result_count))

    import app.db as db

    db.set_analytics_store(_Spy())
    try:
        _record_public_search("kayaking", 0, "unavailable")
        assert recorded == [], "a failed live leg must not be recorded as a gap"

        _record_public_search("kayaking", 0, "degraded")
        assert recorded == [], "a partial live leg must not be recorded as a gap"

        _record_public_search("kayaking", 0, "ok")
        assert recorded == [("kayaking", 0)], "a completed leg with zero results must record"
    finally:
        db.set_analytics_store(None)


def test_public_search_never_stores_an_emailish_query():
    """A visitor who types their own address into the search box should not have
    it kept. Deliberately over-broad: anything `\\S+@\\S+` is dropped."""
    from app.main import _record_public_search

    recorded: list[str] = []

    class _Spy:
        def record_search(self, query: str, result_count: int) -> None:
            recorded.append(query)

    import app.db as db

    db.set_analytics_store(_Spy())
    try:
        _record_public_search("me@example.com", 0, "ok")
        _record_public_search("contact me@example.com please", 0, "ok")
        assert recorded == []
        _record_public_search("email newsletters", 0, "ok")
        assert recorded == ["email newsletters"]
    finally:
        db.set_analytics_store(None)


# --- what an unauthenticated caller can reach ---------------------------------
#
# `/discover/public` takes no session, so anything reachable from it is
# reachable by anyone on the internet at 30 requests per minute per IP. The
# rules are: no model call, no mail, and no persistence beyond the one write
# that is there on purpose.
#
# These assert on an ALLOWLIST of what the handler calls, not a denylist of
# forbidden names. A denylist only catches the spend somebody already thought
# of; wiring in a brand-new helper slips through it silently. An allowlist
# fails on anything new and makes adding it a deliberate edit to this file.


def _called_names(fn) -> set[str]:
    """Every function this one calls, by name, parsed rather than grepped.

    `ast` over a regex because `"_schedule_interpretation" not in source` is
    also satisfied by the string appearing in a comment or a docstring — and a
    guard that a comment can turn green is not a guard.
    """
    import ast
    import inspect
    import textwrap

    tree = ast.parse(textwrap.dedent(inspect.getsource(fn)))
    out: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Call):
            func = node.func
            if isinstance(func, ast.Name):
                out.add(func.id)
            elif isinstance(func, ast.Attribute):
                out.add(func.attr)
    return out


# Every call the anonymous handler is allowed to make. Adding a name here is a
# decision about what an unauthenticated request may trigger — make it knowingly.
ALLOWED_PUBLIC_CALLS = {
    "Query",  # FastAPI param declaration
    "HTTPException",  # the 429
    "DiscoverResponse",  # the response model
    "allow",  # _public_limiter.allow
    "_client_ip",
    "_blend_live_web",
    "search",  # _index.search — in-process, over the local catalog
    "_newsletter_result",
    "_record_public_search",
    "get",
    "len",
    "min",
    "set",
}


def test_the_anonymous_endpoint_calls_nothing_new():
    """An allowlist, so a newly wired call fails here rather than shipping."""
    from app import main

    called = _called_names(main.discover_public)

    # Guard the guard: an extractor returning nothing would make the subset
    # check below pass over an empty set, and this test would protect nothing.
    assert "_record_public_search" in called, "extractor found no calls — the guard is vacuous"
    assert len(called) >= 8

    unexpected = called - ALLOWED_PUBLIC_CALLS
    assert not unexpected, (
        "new call reachable from the unauthenticated endpoint: "
        f"{sorted(unexpected)} — decide whether an anonymous request may trigger it"
    )


def test_the_anonymous_endpoint_never_calls_a_model():
    """A model call here would let an unauthenticated request spend money."""
    from app import main

    called = _called_names(main.discover_public)
    for symbol in ("_schedule_interpretation", "_interpret_and_learn", "interpret"):
        assert symbol not in called

    # Positive control. The authenticated `/discover` DOES schedule interpretation,
    # so the symbol is findable — without this the assertions above would also
    # pass if the function were renamed and the model wired in under a new name.
    assert "_schedule_interpretation" in _called_names(main.discover)


def test_the_only_write_an_anonymous_request_can_trigger_is_the_search_counter():
    """There IS a write here, and it is deliberate — so it is pinned, not denied.

    `_record_public_search` → `record_search` INSERTs/UPDATEs a search counter.
    It feeds the crawler's discovery queue, and it is defended rather than
    prevented: recorded only when the live leg completed (`ok`), email-shaped
    queries dropped before storage, promotion to actual crawler work gated on
    `MIN_SEARCHES_TO_PROMOTE` across distinct days, and the whole endpoint
    capped at 30 requests per minute per IP.

    What this asserts is that it stays the ONLY one. The handler must not reach
    the store directly, and the recorder must not grow a second write.
    """
    from app import main

    handler_calls = _called_names(main.discover_public)
    assert "get_analytics_store" not in handler_calls, "the handler must go through the recorder"
    assert "record_search" not in handler_calls

    recorder_calls = _called_names(main._record_public_search)
    assert "record_search" in recorder_calls  # guard the guard
    assert recorder_calls <= {
        "_looks_like_an_email",
        "get_analytics_store",
        "record_search",
        "warning",
    }, f"the recorder grew a new call: {sorted(recorder_calls)}"


def test_the_search_service_has_no_mail_capability_at_all():
    """Stated as a service-wide fact rather than an assertion about the handler.

    "No email is sent from `/discover/public`" would be vacuously true — there
    is no mail client anywhere in this service to call. Asserting it on the
    handler would read like a meaningful guard while checking for a needle that
    does not exist in the haystack. This is the honest version: if a mail
    dependency is ever added here, this fails and the question gets asked.
    """
    import pathlib

    offenders = []
    for path in pathlib.Path("app").rglob("*.py"):
        text = path.read_text(encoding="utf-8")
        for symbol in ("smtplib", "postmark", "sendgrid", "send_email", "send_mail", "mailgun"):
            if symbol in text.lower():
                offenders.append(f"{path}: {symbol}")
    assert not offenders, f"the search service gained a mail capability: {offenders}"
