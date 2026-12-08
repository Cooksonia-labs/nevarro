"""Harvest sources: generic listing parsing, cross-source dedup, and the polite
fetcher's robots + rate-limit policy (all with injected fetch/clock, no network)."""

import pytest

from app.crawl.sources import PoliteFetcher, extract_newsletter_domains, harvest_all, parse_listing
from app.crawl.sources.registry import SourceConfig

_LISTING = """
<a href="https://foo.substack.com/">Foo</a>
<a href="https://bar.beehiiv.com/subscribe">Bar</a>
<a href="https://baz.ghost.io/">Baz</a>
<a href="https://twitter.com/foo">social noise</a>
<a href="https://substack.com/browse">the platform itself</a>
<a href="https://randomblog.com/post">not a newsletter</a>
"""


def test_parse_listing_keeps_newsletter_domains_with_providers():
    cands = parse_listing(_LISTING, "substack.com", "substack")
    by_domain = {c.domain: c.provider for c in cands}
    assert by_domain == {
        "foo.substack.com": "substack",
        "bar.beehiiv.com": "beehiiv",
        "baz.ghost.io": "ghost",
    }
    assert all(c.source == "substack" for c in cands)
    # twitter (noise), substack.com (the listing's own domain), and randomblog
    # (not a newsletter host) are all excluded.
    assert "twitter.com" not in by_domain
    assert "substack.com" not in by_domain
    assert "randomblog.com" not in by_domain


def test_extract_reads_embedded_refs_not_just_anchors():
    # JS-rendered discovery pages carry newsletter links in an embedded JSON/script
    # blob, not <a href>. The whole-HTML scan must still find them.
    html = (
        '<script>window.__DATA__={"pubs":['
        '{"url":"https://foo.substack.com"},{"url":"https://bar.beehiiv.com"}]}</script>'
    )
    domains = {d for d, _ in extract_newsletter_domains(html, "substack.com")}
    assert domains == {"foo.substack.com", "bar.beehiiv.com"}


def test_extract_excludes_platform_apex_and_service_subdomains():
    html = (
        '<a href="https://substack.com/">apex</a>'
        '<a href="https://www.beehiiv.com/">www</a>'
        '<a href="https://refer.beehiiv.com/x">refer service</a>'
        '<a href="https://realone.beehiiv.com/">a real newsletter</a>'
    )
    domains = {d for d, _ in extract_newsletter_domains(html, "example.com")}
    assert domains == {"realone.beehiiv.com"}


def test_extract_rejects_percent_encoded_false_positives():
    # "%2Fwww.beehiiv.com" must not yield "2fwww.beehiiv.com".
    html = 'href="https://track.example/?u=%2Fwww.beehiiv.com%2F"'
    assert extract_newsletter_domains(html, "example.com") == []


def test_extract_recognizes_kit_com_newsletters():
    html = '<a href="https://indie-games.kit.com/">Indie Games</a>'
    assert extract_newsletter_domains(html, "example.com") == [("indie-games.kit.com", "convertkit")]


def test_harvest_all_dedupes_across_sources_first_wins():
    pages = {
        "https://a.example/list": '<a href="https://one.substack.com/">1</a>',
        "https://b.example/list": (
            '<a href="https://one.substack.com/">dup</a>'
            '<a href="https://two.beehiiv.com/">2</a>'
        ),
    }
    fetch = lambda url: pages.get(url, "")  # noqa: E731
    sources = [
        SourceConfig("sa", ("https://a.example/list",)),
        SourceConfig("sb", ("https://b.example/list", "https://missing.example/x")),
    ]
    cands = harvest_all(fetch, sources)
    assert [c.domain for c in cands] == ["one.substack.com", "two.beehiiv.com"]
    # The first source to surface a domain owns it.
    assert {c.domain: c.source for c in cands} == {
        "one.substack.com": "sa",
        "two.beehiiv.com": "sb",
    }


# --- PoliteFetcher -----------------------------------------------------------


def _clock():
    state = {"t": 0.0}
    slept: list[float] = []

    def now() -> float:
        return state["t"]

    def sleep(s: float) -> None:
        state["t"] += s
        slept.append(s)

    return state, now, sleep, slept


def test_polite_fetcher_rate_limits_per_host():
    state, now, sleep, slept = _clock()

    def http_get(url):
        if url.endswith("/robots.txt"):
            return (404, "", "")  # no robots -> allow
        return (200, "text/html", "<html>ok</html>")

    f = PoliteFetcher(http_get, min_interval=1.0, now=now, sleep=sleep)
    assert f("https://h.example/a") == "<html>ok</html>"  # first: no wait
    state["t"] = 0.3
    assert f("https://h.example/b") == "<html>ok</html>"  # 0.3s later -> wait 0.7
    assert slept == pytest.approx([0.7])


def test_polite_fetcher_obeys_robots_disallow():
    _state, now, sleep, _slept = _clock()

    def http_get(url):
        if url.endswith("/robots.txt"):
            return (200, "text/plain", "User-agent: *\nDisallow: /private")
        return (200, "text/html", "<html>ok</html>")

    f = PoliteFetcher(http_get, min_interval=0, now=now, sleep=sleep)
    assert f("https://h.example/private/x") == ""  # disallowed -> empty
    assert f("https://h.example/public") == "<html>ok</html>"  # allowed


# --- RenderFetcher (fake browser, no real Chromium) -------------------------


class _FakeMouse:
    def wheel(self, dx, dy):
        pass


class _FakePage:
    def __init__(self, content, *, raise_on_goto=False):
        self._content = content
        self._raise = raise_on_goto
        self.closed = False
        self.mouse = _FakeMouse()

    def goto(self, url, **kwargs):
        if self._raise:
            raise RuntimeError("navigation blew up")

    def wait_for_timeout(self, ms):
        pass

    def evaluate(self, expr):
        # Constant height → the adaptive scroll sees no growth and stops early.
        return 1000

    def content(self):
        return self._content

    def close(self):
        self.closed = True


class _FakeBrowser:
    def __init__(self, page):
        self.page = page

    def new_page(self, **kwargs):
        return self.page

    def close(self):
        self.closed = True


class _FakePlaywright:
    def stop(self):
        self.stopped = True


def test_render_fetcher_returns_rendered_content_and_closes_page():
    from app.crawl.sources import RenderFetcher

    page = _FakePage("<html>rendered</html>")
    rf = RenderFetcher(_FakePlaywright(), _FakeBrowser(page), settle_ms=0)
    assert rf("https://x.example/list") == "<html>rendered</html>"
    assert page.closed is True


def test_render_fetcher_yields_empty_on_navigation_error():
    from app.crawl.sources import RenderFetcher

    page = _FakePage("", raise_on_goto=True)
    rf = RenderFetcher(_FakePlaywright(), _FakeBrowser(page), settle_ms=0)
    assert rf("https://x.example/list") == ""  # never raises
    assert page.closed is True


def test_polite_fetcher_drops_non_200_and_non_html():
    _state, now, sleep, _slept = _clock()
    responses = {
        "https://h.example/err": (500, "text/html", "boom"),
        "https://h.example/json": (200, "application/json", "{}"),
    }

    def http_get(url):
        if url.endswith("/robots.txt"):
            return (404, "", "")
        return responses[url]

    f = PoliteFetcher(http_get, min_interval=0, now=now, sleep=sleep)
    assert f("https://h.example/err") == ""
    assert f("https://h.example/json") == ""


def test_harvest_topic_searches_queries_each_topic_and_dedupes():
    from app.crawl.sources.registry import harvest_topic_searches

    seen = []

    def fetch(url):
        seen.append(url)
        return '<a href="https://foo.substack.com/">Foo</a>'

    cands = harvest_topic_searches(
        fetch,
        topics=["wine", "chess"],
        templates=[("substack", "https://substack.com/search/{q}")],
        sleep=lambda _s: None,
    )
    assert any("wine" in u for u in seen) and any("chess" in u for u in seen)
    assert [c.domain for c in cands] == ["foo.substack.com"]  # deduped across topics
    assert cands[0].source == "substack:search"


def test_harvest_topic_searches_retries_an_empty_result():
    from app.crawl.sources.registry import harvest_topic_searches

    calls = {"n": 0}

    def fetch(url):
        # First fetch (throttled) returns nothing; the retry returns a result.
        calls["n"] += 1
        return "" if calls["n"] == 1 else '<a href="https://late.substack.com/">Late</a>'

    cands = harvest_topic_searches(
        fetch,
        topics=["typography"],
        templates=[("substack", "https://substack.com/search/{q}")],
        sleep=lambda _s: None,
    )
    assert calls["n"] == 2  # retried once
    assert [c.domain for c in cands] == ["late.substack.com"]


def test_sources_include_substack_category_pages():
    from app.crawl.sources.registry import SOURCES

    cat = next(c for c in SOURCES if c.name == "substack-category")
    assert cat.urls  # non-empty
    assert all(u.startswith("https://substack.com/discover/category/") for u in cat.urls)
    # A few canonical categories are present.
    joined = " ".join(cat.urls)
    assert "/technology" in joined and "/business" in joined and "/finance" in joined


def test_harvest_source_paces_and_retries_empty_pages():
    from app.crawl.sources.registry import SourceConfig, harvest_source

    calls = {"n": 0}
    slept: list[float] = []

    def fetch(url):
        # First page fetch is throttled (empty); its retry succeeds.
        calls["n"] += 1
        return "" if calls["n"] == 1 else '<a href="https://p.substack.com/">P</a>'

    cfg = SourceConfig("substack-category", ("https://substack.com/discover/category/x",))
    cands = harvest_source(cfg, fetch, pause_s=2.0, sleep=slept.append)
    assert calls["n"] == 2  # retried the empty page once
    assert slept == [6.0]  # retry waited pause_s * 3
    assert [c.domain for c in cands] == ["p.substack.com"]


def test_harvest_source_no_pause_means_no_retry():
    from app.crawl.sources.registry import SourceConfig, harvest_source

    calls = {"n": 0}

    def fetch(url):
        calls["n"] += 1
        return ""  # always empty

    cfg = SourceConfig("s", ("https://a.example/1", "https://a.example/2"))
    # Default pause_s=0 preserves the old behavior: one fetch per url, no retry.
    assert harvest_source(cfg, fetch) == []
    assert calls["n"] == 2


def test_harvest_everything_merges_listing_and_search_deduped():
    from app.crawl.sources import harvest_everything

    def fetch(url):
        if "search" in url:
            return '<a href="https://s.substack.com/">S</a><a href="https://g.ghost.io/">dup</a>'
        return '<a href="https://g.ghost.io/">G</a>'  # ghost explore

    cands = harvest_everything(fetch, sleep=lambda _s: None)
    domains = [c.domain for c in cands]
    assert "g.ghost.io" in domains and "s.substack.com" in domains
    assert domains.count("g.ghost.io") == 1  # ghost listing wins; search dup dropped
