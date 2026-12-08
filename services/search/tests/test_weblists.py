"""Web-list harvesting: turn curated 'best newsletters' lists into candidates,
capturing custom-domain newsletters (org/influencer sites) via page fingerprints.
All with an injected fetch — no network."""

from app.crawl.providers import detect_newsletter_in_page
from app.crawl.sources.weblists import _candidate_hosts, harvest_web_lists


def test_detect_newsletter_in_page_fingerprints_platforms():
    assert detect_newsletter_in_page('<script src="https://cdn.substackcdn.com/a.js">') == "substack"
    assert detect_newsletter_in_page('<iframe src="https://embeds.beehiiv.com/x">') == "beehiiv"
    assert detect_newsletter_in_page('<form action="https://foo.ck.page/subscribe">') == "convertkit"
    assert detect_newsletter_in_page('<a href="https://buttondown.email/x">') == "buttondown"
    assert detect_newsletter_in_page('<meta name="generator" content="Ghost 5.0">') == "ghost"
    # A bare mention of a platform is NOT enough (a site merely linking to Substack).
    assert detect_newsletter_in_page('<a href="https://substack.com">we love substack</a>') is None
    assert detect_newsletter_in_page("<html><body>just a blog</body></html>") is None


def test_candidate_hosts_extracts_and_filters_noise():
    text = (
        "See [Foo](https://foo.substack.com/) and https://garbageday.example/ and "
        "![badge](https://img.shields.io/x.svg) and https://github.com/a/b and "
        "https://en.wikipedia.org/wiki/Newsletter and www.Foo.Substack.com again"
    )
    hosts = _candidate_hosts(text)
    assert "foo.substack.com" in hosts
    assert "garbageday.example" in hosts
    # noise + infra filtered:
    assert "img.shields.io" not in hosts and "github.com" not in hosts
    assert "en.wikipedia.org" not in hosts
    # deduped + www-stripped (foo.substack.com appears once):
    assert hosts.count("foo.substack.com") == 1


def _fetcher(pages):
    def fetch(url):
        return pages.get(url, "")
    return fetch


def test_harvest_web_lists_takes_platforms_and_verifies_custom_domains():
    LIST_URL = "https://list.example/awesome"
    pages = {
        LIST_URL: (
            "[A](https://foo.substack.com/) "       # platform → direct
            "[B](https://garbageday.example/) "      # custom → verify (newsletter)
            "[C](https://randomblog.example/) "      # custom → verify (not a newsletter)
            "[D](https://github.com/x/y)"            # noise → skipped
        ),
        "https://garbageday.example/": '<iframe src="https://embeds.beehiiv.com/p"></iframe>',
        "https://randomblog.example/": "<html><body>hello</body></html>",
    }
    cands = harvest_web_lists(_fetcher(pages), urls=[LIST_URL], sleep=lambda _s: None)
    by_domain = {c.domain: (c.provider, c.source) for c in cands}
    assert by_domain == {
        "foo.substack.com": ("substack", "weblist"),
        "garbageday.example": ("beehiiv", "weblist-custom"),
    }
    assert "randomblog.example" not in by_domain  # verified, not a newsletter → dropped


def test_harvest_web_lists_respects_verify_limit():
    LIST_URL = "https://list.example/awesome"
    calls = {"n": 0}

    def fetch(url):
        if url == LIST_URL:
            return "https://a.example/ https://b.example/ https://c.example/"
        calls["n"] += 1  # a custom-domain verification fetch
        return '<script src="https://cdn.substackcdn.com/x.js"></script>'

    cands = harvest_web_lists(fetch, urls=[LIST_URL], verify_limit=2, sleep=lambda _s: None)
    assert calls["n"] == 2  # only two custom domains verified
    assert len(cands) == 2
