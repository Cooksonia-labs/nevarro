from app.catalog import load_seed_catalog
from app.crawl.expander import DiscoveredNewsletter
from app.crawl.job import run_crawl
from app.crawl.loader import load_issue_htmls
from app.crawl.store import InMemoryDiscoveredStore


# --- loader (DB rows + R2 fetch both injected) -----------------------------


def test_load_issue_htmls_joins_rows_and_objects():
    rows = lambda limit: [("tldr.tech", "k1"), ("thediff.co", "k2")][:limit]
    objects = {"k1": "<a href='https://x.substack.com'>x</a>", "k2": "<p>hi</p>"}
    issues = load_issue_htmls(rows, lambda k: objects[k])
    assert [i.sender_domain for i in issues] == ["tldr.tech", "thediff.co"]
    assert issues[0].html.startswith("<a")


def test_load_issue_htmls_skips_fetch_failures():
    rows = lambda limit: [("a.com", "ok"), ("b.com", "missing")]

    def get_object(key: str) -> str:
        if key == "missing":
            raise KeyError("not found")
        return "<p>ok</p>"

    issues = load_issue_htmls(rows, get_object)
    assert [i.sender_domain for i in issues] == ["a.com"]


def test_load_issue_htmls_respects_limit():
    calls = {}

    def rows(limit: int):
        calls["limit"] = limit
        return [("a.com", "k")]

    load_issue_htmls(rows, lambda k: "<p>x</p>", limit=42)
    assert calls["limit"] == 42


# --- discovered store ------------------------------------------------------


def test_discovered_store_roundtrip():
    store = InMemoryDiscoveredStore()
    added = store.upsert_many(
        [
            DiscoveredNewsletter("gem.substack.com", "substack", 3),
            DiscoveredNewsletter("news.beehiiv.com", "beehiiv", 1),
        ]
    )
    assert added == 2
    # Re-upsert is idempotent (no new rows).
    assert store.upsert_many([DiscoveredNewsletter("gem.substack.com", "substack", 5)]) == 0

    loaded = store.load_all()
    domains = {n.domain for n in loaded}
    assert domains == {"gem.substack.com", "news.beehiiv.com"}
    assert all(n.source == "crawled" for n in loaded)


# --- end-to-end through run_crawl with a fake loader -----------------------


def test_crawl_persists_discoveries_for_next_boot():
    store = InMemoryDiscoveredStore()
    catalog = load_seed_catalog()

    def load_issues():
        # tldr.tech links a brand-new Substack and an existing catalog newsletter.
        from app.crawl.expander import IssueHtml

        return [
            IssueHtml(
                "tldr.tech",
                "<a href='https://gem.substack.com/p'>x</a>"
                "<a href='https://stratechery.com/p'>y</a>",
            )
        ]

    _grown, result = run_crawl(catalog, load_issues)
    store.upsert_many(result.discovered)

    # Next boot: seed + persisted discovery includes the new Substack.
    next_domains = {n.domain for n in store.load_all()}
    assert "gem.substack.com" in next_domains
    # The link to a known newsletter became a citation edge, not a discovery.
    assert ("tldr.tech", "stratechery.com") in result.citation_edges
    assert all(d.domain != "stratechery.com" for d in result.discovered)
