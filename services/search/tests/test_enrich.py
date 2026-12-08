"""Enrichment: HTML -> real name/description/category, and the store roundtrip
that turns a placeholder discovered row into a topic-searchable one."""

from app.crawl.enrich import (
    EnrichedMeta,
    classify,
    enrich_domains,
    extract_author,
    extract_meta,
)
from app.crawl.expander import DiscoveredNewsletter
from app.crawl.store import InMemoryDiscoveredStore


def _author(html):
    from app.crawl.enrich import _meta_map

    return extract_author(html, _meta_map(html))


def test_extract_author_from_open_graph():
    assert _author('<meta property="article:author" content="Casey Newton">') == "Casey Newton"


def test_extract_author_from_meta_name():
    assert _author('<meta name="author" content="Matt Levine">') == "Matt Levine"


def test_extract_author_from_jsonld_author_object():
    html = '<script type="application/ld+json">{"@type":"Article","author":{"@type":"Person","name":"Ben Thompson"}}</script>'
    assert _author(html) == "Ben Thompson"


def test_extract_author_from_jsonld_graph_person():
    html = ('<script type="application/ld+json">'
            '{"@graph":[{"@type":"WebSite"},{"@type":"Person","name":"Lenny Rachitsky"}]}</script>')
    assert _author(html) == "Lenny Rachitsky"


def test_extract_author_from_rss_managing_editor():
    html = "<rss><channel><managingEditor>editor@x.com (Jane Doe)</managingEditor></channel></rss>"
    assert _author(html) == "Jane Doe"


def test_extract_author_rejects_urls_and_emails():
    assert _author('<meta property="article:author" content="https://facebook.com/x">') == ""
    assert _author('<meta name="author" content="noreply@example.com">') == ""


def test_extract_author_none_when_absent():
    assert _author("<html><body>a staff-written newsletter</body></html>") == ""


def test_extract_meta_includes_author():
    html = ('<title>Platformer</title>'
            '<meta property="article:author" content="Casey Newton">')
    assert extract_meta(html, "platformer.news").author == "Casey Newton"


def test_store_roundtrip_persists_author():
    store = InMemoryDiscoveredStore()
    store.upsert_many([DiscoveredNewsletter("platformer.news", "ghost", 1)])
    store.upsert_enrichment({"platformer.news": EnrichedMeta(
        name="Platformer", description="tech + democracy", category="tech", author="Casey Newton")})
    [nl] = store.load_all()
    assert nl.author == "Casey Newton"


def test_extract_meta_prefers_open_graph():
    html = """
    <html><head>
      <title>Home | Aftermath</title>
      <meta property="og:site_name" content="Aftermath">
      <meta property="og:description"
            content="Worker-owned reporting on video games and the people who play them.">
    </head><body><p>ignored because og wins</p></body></html>
    """
    meta = extract_meta(html, "aftermath.site")
    assert meta.name == "Aftermath"
    assert "video games" in meta.description
    assert meta.category == "gaming"


def test_extract_meta_falls_back_title_then_meta_then_paragraph():
    # No og tags: name from <title>, description from <meta name=description>.
    html = (
        "<title>The Diff</title>"
        '<meta name="description" content="A newsletter about finance, markets and investing.">'
    )
    meta = extract_meta(html, "thediff.co")
    assert meta.name == "The Diff"
    assert meta.description.startswith("A newsletter about finance")
    assert meta.category == "finance"

    # No og, no meta description: fall through to the first real paragraph.
    html2 = (
        "<title>Garden Weekly</title>"
        "<p>Nav</p>"
        "<p>Practical climate and sustainability tips for a greener home, every week.</p>"
    )
    meta2 = extract_meta(html2, "gardenweekly.com")
    assert meta2.description.startswith("Practical climate")
    assert meta2.category == "climate"


def test_extract_meta_last_resort_is_domain_label():
    meta = extract_meta("<html><body>no title, no meta</body></html>", "cool-letter.beehiiv.com")
    assert meta.name  # never empty
    assert meta.category == "uncategorized"


def test_classify_matches_categories_and_defaults_uncategorized():
    assert classify("A weekly gaming and esports digest") == "gaming"
    assert classify("bitcoin, ethereum and web3 news") == "crypto"
    assert classify("random musings about my cat") == "uncategorized"


def test_enrich_domains_skips_failures_and_respects_limit():
    pages = {
        "a.com": '<meta property="og:site_name" content="A"><meta name="description" content="ai and machine learning">',
        "c.com": "",  # empty body -> skipped
    }

    def fetch(domain: str) -> str:
        if domain == "b.com":
            raise RuntimeError("boom")  # network failure -> skipped, not fatal
        return pages.get(domain, "")

    out = enrich_domains(["a.com", "b.com", "c.com"], fetch)
    assert set(out) == {"a.com"}
    assert out["a.com"].category == "ai"

    # limit stops early.
    many = {d: '<meta property="og:site_name" content="x">' for d in ("d.com", "e.com", "f.com")}
    assert len(enrich_domains(many, lambda d: many[d], limit=2)) == 2


def test_store_enrichment_roundtrip_makes_row_searchable():
    store = InMemoryDiscoveredStore()
    store.upsert_many([DiscoveredNewsletter("foo.beehiiv.com", "beehiiv", 2)])

    # Before enrichment: placeholder metadata, and it's pending.
    before = store.load_all()[0]
    assert before.name == "Foo"
    assert before.category == "uncategorized"
    assert store.domains_needing_enrichment(10) == ["foo.beehiiv.com"]

    # Enrich, then it carries real metadata and is no longer pending.
    updated = store.upsert_enrichment(
        {"foo.beehiiv.com": EnrichedMeta("Foo Gaming", "A gaming newsletter", "gaming")}
    )
    assert updated == 1
    assert store.domains_needing_enrichment(10) == []
    after = store.load_all()[0]
    assert after.name == "Foo Gaming"
    assert after.category == "gaming"
    assert after.description == "A gaming newsletter"


def test_extract_meta_decodes_html_entities():
    html = (
        '<meta property="og:site_name" content="The Aviation Hub&#x27;s Digest">'
        '<meta property="og:description" content="Bob &amp; Alice on jets">'
    )
    meta = extract_meta(html, "aviation.example")
    assert "'" in meta.name and "&#x27;" not in meta.name
    assert "Bob & Alice" in meta.description
