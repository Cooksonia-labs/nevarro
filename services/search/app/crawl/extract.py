"""Extract outbound link domains from newsletter issue HTML.

Pure + dependency-free (stdlib HTMLParser) so it's fast and trivially testable.
Newsletters cite each other via links; those links are the raw material for both
the citation graph (Phase 5) and catalog growth (Phase 6).
"""

from __future__ import annotations

from html.parser import HTMLParser
from urllib.parse import urlparse

# Domains that appear in almost every newsletter but are never themselves
# newsletters — never treat these as citations or discovery candidates.
_NOISE_DOMAINS = frozenset(
    {
        "twitter.com",
        "x.com",
        "facebook.com",
        "instagram.com",
        "linkedin.com",
        "youtube.com",
        "youtu.be",
        "tiktok.com",
        "google.com",
        "apple.com",
        "amazon.com",
        "github.com",
        "unsubscribe.com",
        "list-manage.com",
        "mailchimp.com",
        "paypal.com",
        "patreon.com",
    }
)


def normalize_domain(host: str) -> str:
    """Lowercase, strip a leading `www.`. Keeps provider subdomains (e.g.
    `foo.substack.com`) intact — those identify the specific newsletter."""
    host = host.lower().strip()
    if host.startswith("www."):
        host = host[4:]
    return host


class _AnchorParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.hrefs: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag != "a":
            return
        for name, value in attrs:
            if name == "href" and value:
                self.hrefs.append(value)


def extract_outbound_domains(html: str, source_domain: str) -> set[str]:
    """Return the distinct external domains an issue links to, excluding the
    sender's own domain and well-known noise domains."""
    parser = _AnchorParser()
    parser.feed(html)
    source = normalize_domain(source_domain)

    domains: set[str] = set()
    for href in parser.hrefs:
        parsed = urlparse(href)
        if parsed.scheme not in ("http", "https") or not parsed.netloc:
            continue
        domain = normalize_domain(parsed.netloc)
        if not domain or domain == source:
            continue
        if domain in _NOISE_DOMAINS:
            continue
        domains.add(domain)
    return domains
