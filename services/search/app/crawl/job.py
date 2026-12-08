"""Crawl orchestration: stored issues → grown catalog with refreshed authority.

The issue source is injected (`IssueLoader`) so this is testable with fixtures
and so the production wiring — reading sanitized issue HTML from R2 keyed by the
`newsletter_issues` rows in Postgres — lives in one small adapter rather than
being tangled through the logic. Wiring that adapter + a schedule is the
remaining integration step (see the loose-ends doc).
"""

from __future__ import annotations

from collections.abc import Callable, Iterable

from ..catalog import Catalog
from ..citations import apply_pagerank
from .expander import CrawlResult, IssueHtml, discover_from_issues, merge_discovered

# Returns the stored issues to mine for links. Production reads from Postgres+R2.
IssueLoader = Callable[[], Iterable[IssueHtml]]


def run_crawl(catalog: Catalog, load_issues: IssueLoader) -> tuple[Catalog, CrawlResult]:
    """Discover from stored issues, merge new newsletters into the catalog, and
    recompute PageRank with the discovered citation edges folded in.

    Returns the grown, re-ranked catalog and the raw crawl result (for logging /
    observability)."""
    result = discover_from_issues(load_issues(), catalog)
    grown = merge_discovered(catalog, result.discovered)
    reranked = apply_pagerank(grown, extra_edges=result.citation_edges)
    return reranked, result
