"""Turn links inside stored issues into catalog growth + citation edges.

Pure logic, fed by an integration layer (not in this module) that reads stored
issue HTML from Postgres/R2. Given each issue's sender domain and HTML, this:

  * emits **citation edges** (sender → linked domain) whenever the linked domain
    is already a known newsletter — these enrich the PageRank graph; and
  * surfaces **discovered** newsletters — linked domains not yet in the catalog
    that fingerprint as a newsletter platform — as candidates to add.

Keeping this pure means the whole discovery pipeline is unit-tested without a
database or network; the scheduled job just supplies real issue HTML.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass, field

from ..catalog import Catalog, Newsletter
from ..pagerank import Edge
from .extract import extract_outbound_domains, normalize_domain
from .providers import detect_provider_by_domain, looks_like_newsletter


@dataclass(frozen=True)
class IssueHtml:
    """One stored issue: the sender's domain and the issue's (sanitized) HTML."""

    sender_domain: str
    html: str


@dataclass(frozen=True)
class DiscoveredNewsletter:
    domain: str
    provider: str
    # How many distinct known senders linked to it (a crude popularity prior).
    referrers: int


@dataclass
class CrawlResult:
    citation_edges: list[Edge] = field(default_factory=list)
    discovered: list[DiscoveredNewsletter] = field(default_factory=list)


def discover_from_issues(issues: Iterable[IssueHtml], catalog: Catalog) -> CrawlResult:
    known = {n.domain for n in catalog.newsletters}
    edges: set[Edge] = set()
    referrers: dict[str, set[str]] = {}
    provider_of: dict[str, str] = {}

    for issue in issues:
        source = normalize_domain(issue.sender_domain)
        linked = extract_outbound_domains(issue.html, source)
        for domain in linked:
            if domain in known:
                # Known newsletter → real citation edge for PageRank.
                edges.add((source, domain))
            elif looks_like_newsletter(domain, issue.html):
                # New candidate newsletter.
                provider = detect_provider_by_domain(domain) or "unknown"
                provider_of[domain] = provider
                referrers.setdefault(domain, set()).add(source)

    discovered = [
        DiscoveredNewsletter(domain=d, provider=provider_of[d], referrers=len(refs))
        for d, refs in referrers.items()
    ]
    discovered.sort(key=lambda d: d.referrers, reverse=True)
    return CrawlResult(citation_edges=sorted(edges), discovered=discovered)


def merge_discovered(catalog: Catalog, discovered: Iterable[DiscoveredNewsletter]) -> Catalog:
    """Return a catalog with newly-discovered newsletters appended (deduped by
    domain). Names/descriptions are placeholders until enriched — enough to be
    searchable and to participate in the graph."""
    known = {n.domain for n in catalog.newsletters}
    additions: list[Newsletter] = []
    for d in discovered:
        if d.domain in known:
            continue
        label = d.domain.split(".")[0].replace("-", " ").title()
        additions.append(
            Newsletter(
                name=label,
                domain=d.domain,
                signup_url=f"https://{d.domain}/",
                provider=d.provider,
                category="uncategorized",
                description=f"Discovered newsletter on {d.provider}.",
                source="crawled",
            )
        )
        known.add(d.domain)
    return Catalog(newsletters=[*catalog.newsletters, *additions])
