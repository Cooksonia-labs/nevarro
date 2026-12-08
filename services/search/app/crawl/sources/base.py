"""Shared types + parsing for harvest sources.

A harvest source is a set of listing URLs (a platform's discovery page, a
newsletter directory) whose HTML references many individual newsletters. Two
extraction passes make this robust to how the page is built:

  * **anchors** — outbound `<a href>` domains (server-rendered pages), and
  * **embedded refs** — a regex over the *whole* HTML for newsletter-platform
    subdomains (`foo.substack.com`, `bar.beehiiv.com`, …). Discovery pages on
    Substack/Ghost/beehiiv are JavaScript-rendered: the newsletter links live in
    an embedded JSON/hydration blob, not in `<a href>`, so the anchor pass alone
    finds nothing. The regex pass recovers them.

Both passes keep only hosts that fingerprint as a hosted newsletter platform,
excluding the platform's own apex + service subdomains (www/app/help/…).
"""

from __future__ import annotations

import re
from dataclasses import dataclass

from ..extract import extract_outbound_domains, normalize_domain
from ..providers import _PROVIDER_SUFFIXES, detect_provider_by_domain, looks_like_newsletter

# Every hosted-newsletter platform apex (substack.com, beehiiv.com, …).
_PLATFORM_SUFFIXES: tuple[str, ...] = tuple(
    sorted({suffix for suffixes in _PROVIDER_SUFFIXES.values() for suffix in suffixes})
)

# Subdomain labels that are the platform's own site, not anyone's newsletter.
_SERVICE_LABELS = frozenset(
    {
        "www", "on", "go", "link", "mail", "email", "docs", "help", "support",
        "status", "blog", "api", "app", "cdn", "static", "assets", "community",
        "developer", "developers", "careers", "press", "about", "jobs", "team",
        "legal", "privacy", "terms", "pages", "media", "refer", "open", "reader",
    }
)

# `label.platformsuffix` anywhere in the HTML (anchors, JSON, scripts). The
# leading lookbehind rejects a label glued to a preceding alphanumeric or a
# percent-escape (`%2Fwww.beehiiv.com` must not yield `2fwww.beehiiv.com`).
_PLATFORM_DOMAIN_RE = re.compile(
    r"(?<![a-z0-9%])([a-z0-9][a-z0-9-]*)\.("
    + "|".join(re.escape(s) for s in _PLATFORM_SUFFIXES)
    + r")\b"
)


@dataclass(frozen=True)
class Candidate:
    """A newsletter domain a harvest source surfaced."""

    domain: str
    provider: str
    source: str  # which harvester found it (observability)


def _is_newsletter_host(domain: str) -> bool:
    """A hosted newsletter lives on a *subdomain* of a platform — not the bare
    apex, and not a service subdomain (www/app/help/…)."""
    if domain in _PLATFORM_SUFFIXES:  # bare platform apex
        return False
    if domain.split(".")[0] in _SERVICE_LABELS:
        return False
    return looks_like_newsletter(domain)


def _embedded_platform_hosts(html: str) -> set[str]:
    return {f"{label}.{suffix}" for label, suffix in _PLATFORM_DOMAIN_RE.findall(html.lower())}


def extract_newsletter_domains(html: str, listing_domain: str) -> list[tuple[str, str]]:
    """`(domain, provider)` for every newsletter a listing page references, from
    both `<a href>` anchors and the embedded (JS-hydrated) platform references."""
    listing = normalize_domain(listing_domain)
    candidates = set(extract_outbound_domains(html, listing)) | _embedded_platform_hosts(html)
    out: list[tuple[str, str]] = []
    seen: set[str] = set()
    for domain in sorted(candidates):
        if domain == listing or domain in seen or not _is_newsletter_host(domain):
            continue
        seen.add(domain)
        out.append((domain, detect_provider_by_domain(domain) or "unknown"))
    return out


def parse_listing(html: str, listing_domain: str, source: str) -> list[Candidate]:
    """Newsletter candidates from one listing page's HTML."""
    return [
        Candidate(domain=d, provider=p, source=source)
        for d, p in extract_newsletter_domains(html, listing_domain)
    ]
