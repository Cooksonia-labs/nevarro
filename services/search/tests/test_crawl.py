from app.catalog import load_seed_catalog
from app.crawl.expander import IssueHtml, discover_from_issues, merge_discovered
from app.crawl.extract import extract_outbound_domains, normalize_domain
from app.crawl.job import run_crawl
from app.crawl.providers import (
    detect_provider_by_domain,
    detect_provider_by_html,
    looks_like_newsletter,
)


# --- extract ---------------------------------------------------------------


def test_extract_outbound_domains_basic():
    html = """
      <a href="https://www.stratechery.com/post">x</a>
      <a href="https://newsletter.pragmaticengineer.com/p/y">y</a>
      <a href="mailto:a@b.com">mail</a>
      <a href="/relative">rel</a>
    """
    domains = extract_outbound_domains(html, "tldr.tech")
    assert "stratechery.com" in domains
    assert "newsletter.pragmaticengineer.com" in domains
    # mailto and relative links are ignored.
    assert all("@" not in d for d in domains)


def test_extract_excludes_self_and_noise():
    html = """
      <a href="https://tldr.tech/archive">self</a>
      <a href="https://twitter.com/tldr">noise</a>
      <a href="https://thediff.co/p/z">keep</a>
    """
    domains = extract_outbound_domains(html, "tldr.tech")
    assert domains == {"thediff.co"}


def test_normalize_domain_strips_www():
    assert normalize_domain("WWW.Example.com") == "example.com"
    assert normalize_domain("foo.substack.com") == "foo.substack.com"


# --- providers -------------------------------------------------------------


def test_detect_provider_by_domain():
    assert detect_provider_by_domain("foo.substack.com") == "substack"
    assert detect_provider_by_domain("news.beehiiv.com") == "beehiiv"
    assert detect_provider_by_domain("buttondown.email") == "buttondown"
    assert detect_provider_by_domain("example.com") is None


def test_detect_provider_by_html_generator():
    assert detect_provider_by_html('<meta name="generator" content="Ghost 5.0">') == "ghost"
    assert detect_provider_by_html("<html><body>no meta</body></html>") is None


def test_looks_like_newsletter():
    assert looks_like_newsletter("foo.substack.com")
    assert looks_like_newsletter("example.com", '<meta name="generator" content="Ghost">')
    assert not looks_like_newsletter("example.com", "<html></html>")


# --- expander --------------------------------------------------------------


def test_discover_emits_citation_edges_for_known():
    catalog = load_seed_catalog()
    issues = [
        IssueHtml(
            sender_domain="tldr.tech",
            html='<a href="https://stratechery.com/p/1">a</a>',
        )
    ]
    result = discover_from_issues(issues, catalog)
    assert ("tldr.tech", "stratechery.com") in result.citation_edges


def test_discover_surfaces_new_newsletters():
    catalog = load_seed_catalog()
    issues = [
        IssueHtml(
            sender_domain="tldr.tech",
            html='<a href="https://someones.substack.com/p/1">new</a>',
        ),
        IssueHtml(
            sender_domain="thehustle.co",
            html='<a href="https://someones.substack.com/p/2">new again</a>',
        ),
    ]
    result = discover_from_issues(issues, catalog)
    found = {d.domain: d for d in result.discovered}
    assert "someones.substack.com" in found
    assert found["someones.substack.com"].provider == "substack"
    # Two distinct senders linked it.
    assert found["someones.substack.com"].referrers == 2


def test_discover_ignores_non_newsletter_links():
    catalog = load_seed_catalog()
    issues = [IssueHtml(sender_domain="tldr.tech", html='<a href="https://random-blog.org/x">x</a>')]
    result = discover_from_issues(issues, catalog)
    assert result.discovered == []


def test_merge_discovered_grows_catalog():
    catalog = load_seed_catalog()
    before = len(catalog)
    issues = [
        IssueHtml(sender_domain="tldr.tech", html='<a href="https://fresh.beehiiv.com/p">x</a>')
    ]
    result = discover_from_issues(issues, catalog)
    grown = merge_discovered(catalog, result.discovered)
    assert len(grown) == before + 1
    assert any(n.domain == "fresh.beehiiv.com" and n.source == "crawled" for n in grown.newsletters)


# --- job orchestration -----------------------------------------------------


def test_run_crawl_grows_and_reranks():
    catalog = load_seed_catalog()
    before = len(catalog)

    def load_issues():
        return [
            IssueHtml(sender_domain="tldr.tech", html='<a href="https://gem.substack.com/p">x</a>'),
            IssueHtml(sender_domain="thediff.co", html='<a href="https://stratechery.com/p">y</a>'),
        ]

    grown, result = run_crawl(catalog, load_issues)
    # Catalog grew by the discovered newsletter.
    assert len(grown) == before + 1
    # Every newsletter has a pagerank score in range after re-ranking.
    assert all(0.0 <= n.pagerank <= 1.0 for n in grown.newsletters)
    # The discovered citation edge was real.
    assert ("thediff.co", "stratechery.com") in result.citation_edges


def test_provider_for_seed_derives_from_the_domain():
    """A seed row that never stated a provider still gets one when its domain is
    a platform host — `expand_catalog.py` defaults `provider` to "custom", and
    `attempt_signup` reads "custom" as "no handler"."""
    from app.catalog import provider_for_seed

    assert provider_for_seed({"domain": "foo.substack.com", "provider": "custom"}) == "substack"
    assert provider_for_seed({"domain": "bar.beehiiv.com", "provider": ""}) == "beehiiv"
    assert provider_for_seed({"domain": "baz.example.com", "provider": "custom"}) == "custom"


def test_provider_for_seed_never_overrides_a_stated_provider():
    """`passport` / `bloomberg` / a custom-domain Substack record something the
    domain cannot show; deriving must not flatten them."""
    from app.catalog import provider_for_seed

    assert provider_for_seed({"domain": "stratechery.com", "provider": "passport"}) == "passport"
    assert provider_for_seed({"domain": "garbageday.email", "provider": "substack"}) == "substack"
