"""Live newsletter web search: parse Substack's top/search payload, paginate +
dedupe + cache, and blend into local hits. All with injected fetch — no network."""

import httpx

from app.catalog import Newsletter
from app.live_discovery import blend, clear_cache, live_search, parse_publications
from app.search import SearchHit

# Mirrors the real top/search shape: each item carries a `publication` and/or
# `context.users[].primary_publication`.
PAGE1 = {
    "items": [
        {"type": "post", "publication": {
            "id": 1, "subdomain": "foo", "custom_domain": None, "name": "Foo News",
            "hero_text": "All about foo", "author_name": "Al", "freeSubscriberCount": 1200}},
        {"type": "post", "context": {"users": [
            {"primary_publication": {"id": 2, "subdomain": "bar", "name": "Bar Weekly"}}]}},
        # same publication id as the first, but now with a custom domain -> upgrade
        {"type": "post", "publication": {
            "id": 1, "subdomain": "foo", "custom_domain": "www.foonews.com", "name": "Foo News"}},
    ],
    "nextCursor": "CUR2",
}
PAGE2 = {
    "items": [{"type": "post", "publication": {"id": 3, "subdomain": "baz", "name": "Baz"}}],
    "nextCursor": None,
}


def test_parse_publications_dedupes_by_id_and_prefers_custom_domain():
    nls = parse_publications(PAGE1)
    by_domain = {n.domain: n for n in nls}
    assert set(by_domain) == {"foonews.com", "bar.substack.com"}  # www stripped, custom preferred
    foo = by_domain["foonews.com"]
    assert foo.name == "Foo News" and foo.description == "All about foo"
    assert foo.subscribers == 1200 and foo.author == "Al" and foo.provider == "substack"
    assert foo.source == "live"


def test_live_search_paginates_dedupes_and_caches():
    clear_cache()
    calls = []

    def fetch(url):
        calls.append(url)
        return PAGE2 if "cursor=" in url else PAGE1

    got, status = live_search("wine", fetch=fetch, max_pages=2)
    assert [n.domain for n in got] == ["foonews.com", "bar.substack.com", "baz.substack.com"]
    assert status == "ok"
    assert len(calls) == 2 and "cursor=CUR2" in calls[1]  # followed the cursor

    # Second call for the same query is served from cache (no new fetches).
    again, again_status = live_search("wine", fetch=fetch, max_pages=2)
    assert [n.domain for n in again] == [n.domain for n in got]
    assert again_status == "ok"
    assert len(calls) == 2


def test_live_search_stops_when_no_cursor():
    clear_cache()
    calls = []

    def fetch(url):
        calls.append(url)
        return {"items": [{"publication": {"id": 9, "subdomain": "solo", "name": "Solo"}}]}  # no nextCursor

    got, status = live_search("chess", fetch=fetch, max_pages=5)
    assert [n.domain for n in got] == ["solo.substack.com"]
    assert status == "ok"
    assert len(calls) == 1  # stopped after page 1 (no cursor)


def test_live_search_survives_a_failing_fetch():
    clear_cache()

    def boom(url):
        raise RuntimeError("substack down")

    results, status = live_search("aviation", fetch=boom)
    assert results == []  # never raises
    assert status == "unavailable"


# --- live status: "could not look" is not "found nothing" ---------------------
#
# The bug these pin: `complete` was computed as `cursor is None`, and `cursor`
# starts as None — so when page 1 raised, a failed lookup was cached as an
# authoritative *complete empty* result for the full 600s TTL. Every later
# request for that query then answered "no matches" instantly from cache. Any
# exception did it, including an HTTP 429, which fails instantly and correlates
# with traffic — so it degraded worst exactly when most people were looking.

# The real feed always carries these four keys; captured from a live call to
# substack.com/api/v1/top/search. `items: []` is **synthetic by necessity** —
# Substack's search is a fuzzy feed and was never observed returning an empty
# `items` (even the nonsense query "zzqxwvpltmgh" came back with 19). This
# fixture therefore encodes the contract we want for a genuine no-results
# upstream, not a captured sample. Labelled rather than passed off as real.
EMPTY_FEED_PAGE = {
    "items": [],
    "nextCursor": None,
    "originalCursorTimestamp": "2026-08-20T15:40:11.839Z",
    "trackingParameters": {},
}


def test_timeout_on_first_page_is_unavailable_not_empty():
    """A timed-out leg must be distinguishable from a genuine no-results."""
    clear_cache()

    def timeout(url):
        raise httpx.ReadTimeout("substack slow")

    results, status = live_search("orienteering", fetch=timeout)
    assert results == []
    assert status == "unavailable"


def test_genuine_empty_feed_is_ok():
    """The other side of the same coin: upstream answered, and it had nothing."""
    clear_cache()
    results, status = live_search("orienteering", fetch=lambda url: EMPTY_FEED_PAGE)
    assert results == []
    assert status == "ok"  # NOT "unavailable" — we looked, there was nothing


def test_timeout_is_not_cached_so_the_next_call_retries():
    """THE regression. A transient failure must not poison the query.

    Before the fix this failed: the first call cached `([], complete=True)` for
    600s, so the second call short-circuited on the cache and returned no
    results without ever calling `working`.
    """
    clear_cache()

    def timeout(url):
        raise httpx.ReadTimeout("substack slow")

    first, first_status = live_search("orienteering", fetch=timeout)
    assert (first, first_status) == ([], "unavailable")

    calls = []

    def working(url):
        calls.append(url)
        return {"items": [{"publication": {"id": 7, "subdomain": "orient", "name": "Orient"}}]}

    second, second_status = live_search("orienteering", fetch=working)
    assert calls, "the failed leg was cached — the retry never reached upstream"
    assert [n.domain for n in second] == ["orient.substack.com"]
    assert second_status == "ok"


def test_http_error_is_unavailable_and_not_cached():
    """429 is the fast, load-correlated path into the same bug as a timeout."""
    clear_cache()

    def rate_limited(url):
        raise httpx.HTTPStatusError(
            "429", request=httpx.Request("GET", "https://substack.com"),
            response=httpx.Response(429),
        )

    results, status = live_search("surfing", fetch=rate_limited)
    assert (results, status) == ([], "unavailable")

    calls = []

    def working(url):
        calls.append(url)
        return {"items": [{"publication": {"id": 8, "subdomain": "surf", "name": "Surf"}}]}

    again, again_status = live_search("surfing", fetch=working)
    assert calls, "a 429 was cached as a complete empty result"
    assert [n.domain for n in again] == ["surf.substack.com"]
    assert again_status == "ok"


def test_failure_after_a_good_page_is_degraded_not_unavailable():
    """Partial results are real results — render them, don't discard them."""
    clear_cache()
    calls = []

    def flaky(url):
        calls.append(url)
        if "cursor=" in url:
            raise httpx.ReadTimeout("second page timed out")
        return PAGE1

    results, status = live_search("wine", fetch=flaky, max_pages=3, limit=50)
    assert len(calls) == 2  # page 1 landed, page 2 blew up
    assert [n.domain for n in results] == ["foonews.com", "bar.substack.com"]
    assert status == "degraded"


def test_wall_clock_budget_stops_pagination_before_max_pages():
    """The budget bounds the whole leg, not each page.

    A fake clock advances 2s per page against a never-ending feed (every page
    carries a cursor), so a 5s budget affords two pages and then stops — well
    short of `max_pages=10`. That it stopped on time, rather than on the page
    cap, is the assertion; `degraded` is how the caller learns results were cut
    short.

    With an *injected* fetch the budget can only be enforced between pages —
    the real fetcher additionally shrinks each request's timeout to the
    remaining budget, which is what stops a single slow page from overrunning
    it. Both checks exist for that reason.
    """
    clear_cache()
    clock = {"t": 0.0}
    calls = []

    def now():
        return clock["t"]

    def slow(url):  # every page has a cursor -> pagination never ends on its own
        calls.append(url)
        clock["t"] += 2.0
        return PAGE1

    results, status = live_search(
        "wine", fetch=slow, max_pages=10, limit=500, now=now, budget_s=5.0
    )
    assert len(calls) == 3  # t=0, 2, 4 all under budget; t=6 is not
    assert [n.domain for n in results] == ["foonews.com", "bar.substack.com"]
    assert status == "degraded"


def test_budget_already_spent_fetches_nothing():
    """A zero budget must not fire a request it has no time to finish."""
    clear_cache()
    calls = []

    def fetch(url):
        calls.append(url)
        return PAGE1

    results, status = live_search(
        "wine", fetch=fetch, max_pages=5, limit=50, now=lambda: 0.0, budget_s=0.0
    )
    assert calls == []
    assert (results, status) == ([], "unavailable")


def _hit(name, domain, score):
    nl = Newsletter(name=name, domain=domain, signup_url=f"https://{domain}/",
                    provider="substack", category="x", description="")
    return SearchHit(newsletter=nl, score=score)


def test_blend_local_leads_live_fills_gaps_deduped():
    local = [_hit("A", "a.com", 0.8), _hit("B", "b.substack.com", 0.5)]
    live = [
        Newsletter(name="B dup", domain="b.substack.com", signup_url="", provider="substack",
                   category="x", description=""),  # dup of local -> dropped
        Newsletter(name="C", domain="c.com", signup_url="", provider="substack",
                   category="x", description=""),  # new -> appended
    ]
    out = blend(local, live, limit=10)
    assert [h.newsletter.domain for h in out] == ["a.com", "b.substack.com", "c.com"]
    assert out[-1].score < 0.5  # live hit ranks below the weakest local hit


def test_blend_answers_a_niche_with_no_local_hits():
    live = [Newsletter(name="Niche", domain="niche.substack.com", signup_url="", provider="substack",
                       category="x", description="")]
    out = blend([], live, limit=10)
    assert [h.newsletter.domain for h in out] == ["niche.substack.com"]


def test_parse_publications_carries_the_publisher_logo():
    """Substack hands us a 600px logo per publication. The favicon caches the
    API's /logo proxy queries have nothing for most Substack-hosted titles, so
    dropping this field is the difference between a real mark and initials."""
    payload = {
        "items": [
            {
                "type": "post",
                "publication": {
                    "id": 9,
                    "subdomain": "honest",
                    "custom_domain": "honest-broker.com",
                    "name": "The Honest Broker",
                    "logo_url": "https://substackcdn.com/image/fetch/abc/logo.png",
                },
            }
        ],
        "nextCursor": None,
    }
    (nl,) = parse_publications(payload)
    assert nl.logo_url == "https://substackcdn.com/image/fetch/abc/logo.png"


def test_parse_publications_leaves_logo_empty_when_absent():
    payload = {"items": [{"publication": {"id": 1, "subdomain": "nologo", "name": "No Logo"}}]}
    (nl,) = parse_publications(payload)
    assert nl.logo_url == ""


def test_substack_newsletter_for_resolves_a_subdomain():
    from app.live_discovery import substack_newsletter_for

    nl = substack_newsletter_for("techtalksweekly.substack.com")

    assert nl is not None
    # The provider is the whole point: it is what lets attempt_signup run.
    assert nl.provider == "substack"
    assert nl.domain == "techtalksweekly.substack.com"
    assert nl.signup_url == "https://techtalksweekly.substack.com/"
    assert nl.name


def test_substack_newsletter_for_refuses_what_it_cannot_attribute():
    from app.live_discovery import substack_newsletter_for

    # A custom domain may well be a Substack publication, but nothing in the
    # domain says so — guessing would hand attempt_signup a handler that does
    # not apply, and report a subscribe that never happened.
    assert substack_newsletter_for("thediff.co") is None
    assert substack_newsletter_for("substack.com") is None
    # A nested subdomain is not a publication root.
    assert substack_newsletter_for("a.b.substack.com") is None


def test_by_domain_round_trips_and_expires():
    from app.catalog import Newsletter
    from app.live_discovery import by_domain, clear_cache, remember_domains

    clear_cache()
    nl = Newsletter(
        name="Live Only",
        domain="Live-Only.example.com",
        signup_url="https://live-only.example.com/",
        provider="substack",
        category="uncategorized",
        description="",
        source="live",
    )
    remember_domains([nl], now=lambda: 0.0)

    # Normalized on both write and read.
    assert by_domain("live-only.example.com", now=lambda: 1.0) is nl
    # Past the TTL it is gone rather than stale.
    assert by_domain("live-only.example.com", now=lambda: 10_000.0) is None
    clear_cache()
