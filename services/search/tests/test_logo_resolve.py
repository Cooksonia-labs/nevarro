"""The automatic logo sweep — backoff, resolvers, and the pass itself.

Every network call is injected, so none of this touches the wire or the clock.
"""

from datetime import datetime, timedelta, timezone

from app.catalog import Newsletter
from app.logo_resolve import (
    MAX_BACKOFF,
    PUBLISHER_CDN_HOSTS,
    RECHECK_AFTER,
    RESOLVER_VERSION,
    FailureReason,
    backoff_for,
    extract_icon,
    fetchable_by_api,
    is_due,
    resolve_logo,
    resolve_logo_detail,
    run_sweep,
    same_site,
    select_due,
    substack_logo,
)
from app.logo_store import InMemoryLogoStore, LogoRow

NOW = datetime(2026, 8, 8, 12, 0, tzinfo=timezone.utc)


def _nl(domain: str, name: str = "") -> Newsletter:
    return Newsletter(
        name=name or domain,
        domain=domain,
        signup_url=f"https://{domain}/",
        provider="substack",
        category="tech",
        description="",
    )


def _no_json(_url):
    return None


def _no_html(_url):
    return ""


# --- backoff ------------------------------------------------------------------


def test_backoff_doubles_then_caps():
    assert backoff_for(0) == timedelta(days=1)
    assert backoff_for(1) == timedelta(days=2)
    assert backoff_for(4) == timedelta(days=16)
    # The tail of newsletters that publish no icon anywhere must not be retried
    # every sweep forever — that is the enrichment pass's bug, not ours.
    assert backoff_for(12) == MAX_BACKOFF


def test_never_attempted_is_always_due():
    assert is_due(None, NOW) is True
    assert is_due(LogoRow(domain="a.com"), NOW) is True


def _missed(days_ago: int, attempts: int, version: int = RESOLVER_VERSION) -> LogoRow:
    """A row recording a failed attempt `days_ago`, by resolver `version`."""
    return LogoRow(
        domain="a.com",
        logo_url=None,
        checked_at=NOW - timedelta(days=days_ago),
        attempts=attempts,
        resolver_version=version,
    )


def test_a_failed_domain_waits_out_its_backoff():
    assert is_due(_missed(1, attempts=4), NOW) is False  # 4 attempts -> 16 days
    assert is_due(_missed(17, attempts=4), NOW) is True


def test_a_miss_from_an_older_resolver_does_not_hold_a_domain_in_backoff():
    """The backoff is for publications with no icon anywhere, not for our bugs.

    Production swept the catalog once, mostly failed, and then reported
    `scanned: 0` pass after pass — so a fix to the resolvers would have reached
    the domains it fixed a month later, one at a time. A verdict recorded by an
    older resolver is no evidence about what this one would find.
    """
    stale_verdict = _missed(1, attempts=9, version=RESOLVER_VERSION - 1)
    assert is_due(stale_verdict, NOW) is True

    # Same row, same backoff, current resolver: still parked.
    assert is_due(_missed(1, attempts=9), NOW) is False


def test_a_current_resolvers_hit_is_not_re_resolved_early():
    # The version escape hatch is for misses only — re-resolving every logo on
    # every deploy would be a stampede against the icon services.
    hit = LogoRow(
        domain="a.com",
        logo_url="https://x/y.png",
        checked_at=NOW - timedelta(days=2),
        resolver_version=RESOLVER_VERSION - 1,
    )
    assert is_due(hit, NOW) is False


def test_a_resolved_logo_is_rechecked_only_after_the_window():
    fresh = LogoRow(domain="a.com", logo_url="https://x/y.png", checked_at=NOW - timedelta(days=2))
    assert is_due(fresh, NOW) is False
    stale = LogoRow(
        domain="a.com", logo_url="https://x/y.png", checked_at=NOW - (RECHECK_AFTER + timedelta(1))
    )
    assert is_due(stale, NOW) is True


def test_select_due_puts_never_tried_first_and_respects_the_limit():
    state = {
        "tried.com": LogoRow(domain="tried.com", checked_at=NOW - timedelta(days=90), attempts=1),
    }
    picked = select_due([_nl("tried.com"), _nl("new.com")], state, NOW, limit=1)
    assert [n.domain for n in picked] == ["new.com"]


# --- same-site rule -----------------------------------------------------------


def test_same_site_accepts_the_domain_and_its_subdomains():
    assert same_site("https://example.com/icon.png", "example.com")
    assert same_site("https://assets.example.com/icon.png", "example.com")
    assert same_site("https://www.example.com/icon.png", "example.com")


def test_same_site_rejects_a_third_party_host():
    assert not same_site("https://cdn.mjedge.net/icon.png", "example.com")
    assert not same_site("https://evil.com/icon.png", "example.com")
    # A suffix that isn't a real subdomain boundary.
    assert not same_site("https://notexample.com/icon.png", "example.com")


# --- extract_icon (pure) ------------------------------------------------------


def test_prefers_apple_touch_icon_over_a_small_favicon():
    html = """
      <link rel="icon" sizes="16x16" href="/favicon.ico">
      <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">
    """
    assert extract_icon(html, "example.com") == "https://example.com/apple-touch-icon.png"


def test_prefers_the_largest_declared_icon():
    html = """
      <link rel="icon" sizes="32x32" href="/small.png">
      <link rel="icon" sizes="192x192" href="/big.png">
    """
    assert extract_icon(html, "example.com") == "https://example.com/big.png"


def test_resolves_a_relative_href_against_the_domain():
    html = '<link rel="apple-touch-icon" href="img/mark.png">'
    assert extract_icon(html, "example.com") == "https://example.com/img/mark.png"


def test_accepts_an_icon_on_a_subdomain():
    html = '<link rel="apple-touch-icon" href="https://assets.example.com/mark.png">'
    assert extract_icon(html, "example.com") == "https://assets.example.com/mark.png"


def test_drops_an_icon_hosted_on_a_third_party_cdn():
    # Real case: techcabal.com serves its mark from mjedge.net. The API would
    # refuse to fetch it, so storing it would be storing something we ignore.
    html = '<link rel="apple-touch-icon" href="https://c76c.mjedge.net/mark.png">'
    assert extract_icon(html, "techcabal.com") is None


def test_falls_back_to_og_image_when_nothing_else_is_declared():
    html = '<meta property="og:image" content="https://example.com/banner.png">'
    assert extract_icon(html, "example.com") == "https://example.com/banner.png"


def test_ignores_a_mask_icon_and_empty_html():
    assert extract_icon('<link rel="mask-icon" href="/m.svg">', "example.com") is None
    assert extract_icon("", "example.com") is None


# --- substack resolver --------------------------------------------------------

_PAYLOAD = {
    "items": [
        {"publication": {"name": "Someone Else", "custom_domain": "other.com", "logo_url": "https://substackcdn.com/other.png"}},
        {"publication": {"name": "The Honest Broker", "custom_domain": "www.honest-broker.com", "logo_url": "https://substackcdn.com/hb.png"}},
    ]
}


def test_substack_logo_confirms_by_domain_not_name():
    got = substack_logo("The Honest Broker", "honest-broker.com", lambda _u: _PAYLOAD)
    assert got == "https://substackcdn.com/hb.png"


def test_substack_logo_returns_none_when_no_result_matches_the_domain():
    # A name search alone would happily hand back "Someone Else".
    assert substack_logo("The Honest Broker", "nomatch.com", lambda _u: _PAYLOAD) is None


def test_substack_logo_matches_a_bare_subdomain():
    payload = {"items": [{"publication": {"subdomain": "foo", "logo_url": "https://substackcdn.com/f.png"}}]}
    assert substack_logo("Foo", "foo.substack.com", lambda _u: payload) == "https://substackcdn.com/f.png"


# --- resolve_logo -------------------------------------------------------------


def test_falls_through_to_the_site_when_substack_has_nothing():
    html = '<link rel="apple-touch-icon" href="/mark.png">'
    got = resolve_logo(_nl("example.com"), fetch_json=_no_json, fetch_html=lambda _u: html)
    assert got == "https://example.com/mark.png"


def test_a_raising_resolver_does_not_stop_the_next_one():
    def boom(_url):
        raise RuntimeError("upstream down")

    html = '<link rel="apple-touch-icon" href="/mark.png">'
    got = resolve_logo(_nl("example.com"), fetch_json=boom, fetch_html=lambda _u: html)
    assert got == "https://example.com/mark.png"


def test_returns_none_when_nothing_resolves():
    assert resolve_logo(_nl("example.com"), fetch_json=_no_json, fetch_html=_no_html) is None


# --- the sweep ----------------------------------------------------------------


def test_sweep_resolves_a_domain_with_no_logo():
    store = InMemoryLogoStore()
    html = '<link rel="apple-touch-icon" href="/mark.png">'
    result = run_sweep(
        [_nl("example.com")],
        store,
        now=NOW,
        fetch_json=_no_json,
        fetch_html=lambda _u: html,
        image_ok=lambda _u: True,
    )
    assert result.resolved == 1 and result.scanned == 1
    assert store.logos["example.com"] == "https://example.com/mark.png"


def test_sweep_records_an_attempt_when_nothing_is_found():
    """The behaviour that stops the permanent tail being hammered every run."""
    store = InMemoryLogoStore()
    result = run_sweep(
        [_nl("nodeweekly.com")],
        store,
        now=NOW,
        fetch_json=_no_json,
        fetch_html=_no_html,
        image_ok=lambda _u: True,
    )
    assert result.failed == 1
    row = store.load_state()["nodeweekly.com"]
    assert row.logo_url is None and row.attempts == 1 and row.checked_at == NOW

    # Immediately re-running must not touch it again.
    again = run_sweep(
        [_nl("nodeweekly.com")],
        store,
        now=NOW,
        fetch_json=_no_json,
        fetch_html=_no_html,
        image_ok=lambda _u: True,
    )
    assert again.scanned == 0


def test_sweep_verifies_a_stored_logo_that_still_loads():
    store = InMemoryLogoStore()
    store.upsert_many({"example.com": "https://substackcdn.com/x.png"})
    store.record_result("example.com", "https://substackcdn.com/x.png", now=NOW - RECHECK_AFTER)

    result = run_sweep(
        [_nl("example.com")],
        store,
        now=NOW,
        fetch_json=_no_json,
        fetch_html=_no_html,
        image_ok=lambda _u: True,
    )
    assert result.verified == 1
    assert store.logos["example.com"] == "https://substackcdn.com/x.png"


def test_sweep_heals_a_stored_logo_that_has_rotted():
    store = InMemoryLogoStore()
    store.record_result("example.com", "https://substackcdn.com/dead.png", now=NOW - RECHECK_AFTER)
    html = '<link rel="apple-touch-icon" href="/fresh.png">'

    result = run_sweep(
        [_nl("example.com")],
        store,
        now=NOW,
        fetch_json=_no_json,
        fetch_html=lambda _u: html,
        image_ok=lambda _u: False,  # the stored URL no longer serves an image
    )
    assert result.healed == 1
    assert store.logos["example.com"] == "https://example.com/fresh.png"


def test_sweep_clears_a_dead_logo_it_cannot_replace():
    store = InMemoryLogoStore()
    store.record_result("example.com", "https://substackcdn.com/dead.png", now=NOW - RECHECK_AFTER)

    result = run_sweep(
        [_nl("example.com")],
        store,
        now=NOW,
        fetch_json=_no_json,
        fetch_html=_no_html,
        image_ok=lambda _u: False,
    )
    assert result.cleared == 1
    assert store.load_state()["example.com"].logo_url is None


def test_sweep_honours_its_limit():
    store = InMemoryLogoStore()
    result = run_sweep(
        [_nl(f"n{i}.com") for i in range(10)],
        store,
        now=NOW,
        fetch_json=_no_json,
        fetch_html=_no_html,
        image_ok=lambda _u: True,
        limit=3,
    )
    assert result.scanned == 3


def test_sweep_survives_a_store_that_raises():
    class Exploding(InMemoryLogoStore):
        def record_result(self, domain, logo_url, *, now=None):
            raise RuntimeError("db gone")

    result = run_sweep(
        [_nl("example.com")],
        Exploding(),
        now=NOW,
        fetch_json=_no_json,
        fetch_html=_no_html,
        image_ok=lambda _u: True,
    )
    assert result.scanned == 1 and result.resolved == 0


# --- publisher CDNs, and why the sweep was stricter than the API --------------


def test_accepts_an_icon_on_a_publisher_cdn():
    """The bug that cost nine publications their logo.

    `apps/api/src/routes/logo.ts` has always been willing to fetch a stored logo
    from `substackcdn.com`, and this module dropped exactly those URLs — so for
    every Substack-hosted publication whose name search missed, the sweep threw
    away a real 180px apple-touch-icon the API would have served.
    """
    html = (
        '<link rel="apple-touch-icon" sizes="180x180" '
        'href="https://substackcdn.com/image/fetch/x/apple-touch-icon-180x180.png">'
    )
    assert extract_icon(html, "aliedwards.substack.com") == (
        "https://substackcdn.com/image/fetch/x/apple-touch-icon-180x180.png"
    )


def test_fetchable_by_api_is_the_union_of_same_site_and_the_cdn_allowlist():
    assert fetchable_by_api("https://substackcdn.com/x.png", "anything.substack.com") is True
    assert fetchable_by_api("https://example.com/x.png", "example.com") is True
    assert fetchable_by_api("https://assets.example.com/x.png", "example.com") is True
    # Still refused: an unrelated third-party asset host the API would ignore.
    assert fetchable_by_api("https://c76c.mjedge.net/x.png", "techcabal.com") is False


def test_the_cdn_allowlist_is_not_empty():
    # A frozenset() typo would make every assertion above pass by refusing
    # everything, so pin that the list actually carries the host it exists for.
    assert "substackcdn.com" in PUBLISHER_CDN_HOSTS


# --- failure reasons ----------------------------------------------------------


def test_an_unreachable_page_is_not_reported_as_having_no_icon():
    """The distinction production could not make.

    `failed: 39` cannot tell "these publishers have no icon" (permanent, back
    off) from "we could not reach their pages" (an environment problem, and no
    evidence about the publisher at all). The same sweep resolved ~40% of the
    catalog from a laptop and 2 of 41 in production; only a stored reason can
    say which of those two things was happening.
    """
    got = resolve_logo_detail(_nl("blocked.com"), fetch_json=_no_json, fetch_html=lambda _u: "")
    assert got.url is None
    assert got.reason == FailureReason.PAGE_UNREACHABLE


def test_a_reachable_page_with_no_icon_says_so():
    got = resolve_logo_detail(
        _nl("bare.com"), fetch_json=_no_json, fetch_html=lambda _u: "<html><head></head></html>"
    )
    assert got.url is None
    assert got.reason == FailureReason.NO_ICON_DECLARED


def test_a_raising_page_fetch_is_unreachable_not_an_empty_page():
    def boom(_url):
        raise RuntimeError("connection reset")

    got = resolve_logo_detail(_nl("boom.com"), fetch_json=_no_json, fetch_html=boom)
    assert got.reason == FailureReason.PAGE_UNREACHABLE


def test_a_hit_carries_no_reason():
    html = '<link rel="apple-touch-icon" href="/apple.png">'
    got = resolve_logo_detail(_nl("example.com"), fetch_json=_no_json, fetch_html=lambda _u: html)
    assert got.url == "https://example.com/apple.png"
    assert got.reason is None


def test_the_sweep_counts_reasons_and_stamps_the_resolver_version():
    store = InMemoryLogoStore()
    result = run_sweep(
        [_nl("blocked.com"), _nl("bare.com")],
        store,
        now=NOW,
        fetch_json=_no_json,
        fetch_html=lambda url: "" if "blocked" in url else "<html><head></head></html>",
        image_ok=lambda _u: True,
    )

    assert result.failed == 2
    assert result.as_dict()["reasons"] == {
        FailureReason.NO_ICON_DECLARED: 1,
        FailureReason.PAGE_UNREACHABLE: 1,
    }
    # Stamped, so the next resolver version re-opens both instead of waiting out
    # a backoff earned by a verdict it did not make.
    assert store.rows["blocked.com"].resolver_version == RESOLVER_VERSION
    assert store.rows["blocked.com"].last_reason == FailureReason.PAGE_UNREACHABLE
