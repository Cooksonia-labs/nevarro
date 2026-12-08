"""The discovery coverage gate — the objective check that authorizes deleting
DuckDuckGo. Pure logic plus a guard that the seed catalog alone does NOT meet it
(so DDG can't be removed until the crawler has actually grown coverage)."""

from types import SimpleNamespace

from app.catalog import load_seed_catalog
from app.citations import apply_pagerank
from app.coverage import (
    count_enriched,
    coverage_report,
    failing_queries,
    gate_met,
    is_enriched,
)
from app.search import NewsletterSearchIndex


def _hit(domain: str, description: str = "A real gaming newsletter") -> SimpleNamespace:
    return SimpleNamespace(newsletter=SimpleNamespace(domain=domain, description=description))


def test_is_enriched_flags_placeholders():
    assert is_enriched(SimpleNamespace(description="Weekly finance and markets"))
    assert not is_enriched(SimpleNamespace(description="Discovered newsletter on beehiiv."))


def test_count_enriched_dedupes_by_domain_and_drops_placeholders():
    hits = [
        _hit("a.com"),
        _hit("a.com"),  # duplicate domain
        _hit("b.com"),
        _hit("c.com", "Discovered newsletter on ghost."),  # placeholder -> excluded
    ]
    assert count_enriched(hits) == 2


def test_coverage_report_and_gate_logic():
    class FakeIndex:
        def search(self, query, limit=50):
            n = {"gaming": 20, "ai": 5}.get(query, 0)
            return [_hit(f"{query}-{i}.com") for i in range(n)]

    report = coverage_report(FakeIndex(), queries=("gaming", "ai"))
    assert report == {"gaming": 20, "ai": 5}
    assert failing_queries(report, min_hits=15) == ["ai"]
    assert not gate_met(report, 15)
    assert gate_met({"gaming": 20, "ai": 18}, 15)


def test_seed_only_catalog_does_not_meet_the_gate():
    # The gate's whole purpose: on the seed catalog alone (no crawl growth), niche
    # topics fall short of the bar, so the gate fails and DuckDuckGo must stay.
    index = NewsletterSearchIndex(apply_pagerank(load_seed_catalog()))
    assert failing_queries(coverage_report(index))
