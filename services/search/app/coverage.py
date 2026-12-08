"""Discovery coverage gate.

Does the crawler-grown catalog actually answer real topic searches on its own? We
probe a fixed set of topics and require each to return enough *enriched* (real,
not placeholder) newsletters.

This began as the check that authorized deleting the live DuckDuckGo leg. **DDG
was removed in #258 and the gate has not been met since**, so read it as a
standing quality measure of catalog breadth, not as a decision gate on a decision
that is already made. A failing run means topic search is thin, not that
something is waiting on it.

Pure over an index-like object (`search(query, limit) -> [hit]` where each hit
has `.newsletter`), so it's unit-tested with a fake index and reused by the
`scripts/coverage_report.py` CLI against the real catalog.
"""

from __future__ import annotations

from collections.abc import Iterable

# The placeholder description the crawler writes before enrichment fills in real
# metadata. A hit still carrying it isn't genuinely findable by topic.
_PLACEHOLDER_PREFIX = "Discovered newsletter on "

# Representative topics open discovery must cover to stand in for the live web.
PROBE_QUERIES: tuple[str, ...] = (
    "gaming",
    "ai",
    "finance",
    "crypto",
    "startups",
    "marketing",
    "design",
    "politics",
    "climate",
    "science",
    "health",
    "sports",
    "food",
    "music",
    "books",
    "culture",
)

# Each probe must return at least this many distinct enriched newsletters.
DEFAULT_MIN_HITS = 15


def is_enriched(newsletter) -> bool:
    """A newsletter is real/findable once it carries genuine metadata — i.e. it's
    not a crawler row still wearing the placeholder description."""
    return not (newsletter.description or "").startswith(_PLACEHOLDER_PREFIX)


def count_enriched(hits: Iterable) -> int:
    """Distinct enriched newsletters among search hits (by domain)."""
    domains = {h.newsletter.domain for h in hits if is_enriched(h.newsletter)}
    return len(domains)


def coverage_report(
    index, queries: Iterable[str] = PROBE_QUERIES, *, limit: int = 50
) -> dict[str, int]:
    """`{query: enriched-hit-count}` for every probe query."""
    return {q: count_enriched(index.search(q, limit=limit)) for q in queries}


def failing_queries(report: dict[str, int], min_hits: int = DEFAULT_MIN_HITS) -> list[str]:
    """Probe queries below the bar — empty means the gate is met."""
    return [q for q, n in sorted(report.items()) if n < min_hits]


def gate_met(report: dict[str, int], min_hits: int = DEFAULT_MIN_HITS) -> bool:
    return not failing_queries(report, min_hits)
