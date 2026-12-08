"""Newsletter-provider fingerprinting.

Decides whether a discovered domain looks like a newsletter we could add to the
catalog, and on which platform. Domain-suffix detection covers the big hosted
platforms (a large share of real newsletters); an optional HTML check catches
self-hosted Ghost/Substack-export sites via their generator meta tag.
"""

from __future__ import annotations

import re

# Provider → domain suffixes that identify a newsletter hosted there.
_PROVIDER_SUFFIXES: dict[str, tuple[str, ...]] = {
    "substack": ("substack.com",),
    "beehiiv": ("beehiiv.com",),
    "ghost": ("ghost.io",),
    "convertkit": ("convertkit.com", "ck.page", "kit.com"),
    "buttondown": ("buttondown.email", "buttondown.com"),
    "revue": ("getrevue.co",),
}

# generator meta tag fingerprints for self-hosted platforms.
_GENERATOR_RE = re.compile(
    r'<meta[^>]+name=["\']generator["\'][^>]+content=["\']([^"\']+)["\']',
    re.IGNORECASE,
)


def detect_provider_by_domain(domain: str) -> str | None:
    domain = domain.lower()
    for provider, suffixes in _PROVIDER_SUFFIXES.items():
        for suffix in suffixes:
            if domain == suffix or domain.endswith("." + suffix):
                return provider
    return None


def detect_provider_by_html(html: str) -> str | None:
    match = _GENERATOR_RE.search(html)
    if not match:
        return None
    generator = match.group(1).lower()
    if "ghost" in generator:
        return "ghost"
    if "substack" in generator:
        return "substack"
    if "wordpress" in generator:
        return "wordpress"
    return None


def looks_like_newsletter(domain: str, html: str | None = None) -> bool:
    if detect_provider_by_domain(domain) is not None:
        return True
    return html is not None and detect_provider_by_html(html) is not None


# Signals that a page — on ANY domain, including a custom one — hosts a newsletter
# signup. This is how we capture newsletters that don't live on a platform
# subdomain (garbageday.email, stratechery.com, an org's own site): the page loads
# a newsletter platform's assets or embeds its signup. Kept specific (a platform's
# CDN / signup API / members endpoint / generator tag) rather than a bare mention,
# so a site merely *linking* to Substack isn't misread as being one.
_PAGE_NEWSLETTER_SIGNALS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("substack", re.compile(r"substackcdn\.com|/api/v1/free|content=[\"']substack", re.I)),
    ("beehiiv", re.compile(r"beehiiv\.com/|embeds\.beehiiv|magic\.beehiiv", re.I)),
    ("convertkit", re.compile(r"convertkit\.com|ck\.page|f\.convertkit", re.I)),
    ("buttondown", re.compile(r"buttondown\.(?:email|com)/", re.I)),
    ("mailchimp", re.compile(r"list-manage\.com/subscribe|/subscribe/post\?u=", re.I)),
    ("ghost", re.compile(r"content=[\"']ghost|/members/api/|data-members-form", re.I)),
)


def detect_newsletter_in_page(html: str) -> str | None:
    """The newsletter platform a page's signup is built on, or None. Lets a custom
    domain (not a `*.substack.com` host) be recognised as a newsletter from the
    platform assets/signup it embeds."""
    for provider, pattern in _PAGE_NEWSLETTER_SIGNALS:
        if pattern.search(html):
            return provider
    return None
