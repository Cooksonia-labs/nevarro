"""Harvest newsletters from curated 'best newsletters' web lists.

Platform-suffix harvesting only finds newsletters hosted at `{name}.substack.com`
& co. But a huge share of influencer / organisation newsletters live on their OWN
domain (garbageday.email, platformer.news, a company's site). Curated lists — e.g.
the GitHub "awesome-newsletters" collections — link directly to those.

So: fetch each list, take every outbound host, and split them —
  * a host on a known platform (`foo.substack.com`) becomes a candidate directly;
  * every OTHER host is fetched once and kept only if its page fingerprints as a
    newsletter (`detect_newsletter_in_page`), so a random blog linked in the list
    isn't added.

This is the bridge from "crawl the platforms" to "crawl the web": any page that
embeds a newsletter signup is discoverable, wherever it's hosted.
"""

from __future__ import annotations

import re
import time
from collections.abc import Callable, Iterable

from ..extract import _NOISE_DOMAINS, normalize_domain
from ..providers import detect_newsletter_in_page, detect_provider_by_domain
from .base import Candidate, _is_newsletter_host

Fetch = Callable[[str], str]

# Curated, directly-linked newsletter lists (raw markdown / server-rendered HTML,
# so a plain fetch is enough). Add a list here and its newsletters get harvested.
# Each was validated to serve a list of direct newsletter links (host counts noted);
# every non-platform host is still verified before it's kept, so a stray blog in a
# list is dropped, not added.
WEB_LIST_URLS: tuple[str, ...] = (
    "https://raw.githubusercontent.com/zudochkin/awesome-newsletters/master/README.md",  # ~293
    "https://raw.githubusercontent.com/wallies/awesome-newsletters/master/README.md",    # ~129
    "https://raw.githubusercontent.com/mpron/awesome-newsletters/master/README.md",      # ~38
    "https://raw.githubusercontent.com/alternbits/awesome-ai-newsletters/main/README.md",# ~38
)

_URL_HOST_RE = re.compile(r"https?://([a-z0-9][a-z0-9.-]*[a-z0-9])", re.IGNORECASE)

# Infra / hosting / social / doc hosts that pepper list pages but are never
# themselves newsletters (on top of the shared `_NOISE_DOMAINS`).
_LIST_NOISE: frozenset[str] = frozenset(
    {
        "githubusercontent.com", "raw.githubusercontent.com", "github.io",
        "shields.io", "img.shields.io", "travis-ci.org", "travis-ci.com",
        "wikipedia.org", "en.wikipedia.org", "creativecommons.org", "w3.org",
        "archive.org", "reddit.com", "medium.com", "bit.ly", "goo.gl", "t.co",
        "gravatar.com", "gstatic.com", "googleapis.com", "cloudflare.com",
    }
)


def _candidate_hosts(text: str) -> list[str]:
    """Distinct outbound hosts in a list page, minus obvious non-newsletter noise,
    in first-seen order (stable)."""
    hosts: list[str] = []
    seen: set[str] = set()
    for raw in _URL_HOST_RE.findall(text):
        host = normalize_domain(raw)
        if not host or "." not in host or host in seen:
            continue
        if host in _LIST_NOISE or host in _NOISE_DOMAINS:
            continue
        seen.add(host)
        hosts.append(host)
    return hosts


def harvest_web_lists(
    fetch: Fetch,
    *,
    urls: Iterable[str] = WEB_LIST_URLS,
    verify_limit: int = 1500,
    pause_s: float = 0.0,
    sleep: Callable[[float], None] = time.sleep,
) -> list[Candidate]:
    """Newsletters from curated web lists. Platform-hosted links are taken as-is;
    custom-domain links are fetched once and kept only when their page fingerprints
    as a newsletter. `verify_limit` bounds the custom-domain fetches per run."""
    seen: set[str] = set()
    result: list[Candidate] = []
    to_verify: list[str] = []

    for url in urls:
        for host in _candidate_hosts(fetch(url) or ""):
            provider = detect_provider_by_domain(host)
            if provider:
                if _is_newsletter_host(host) and host not in seen:
                    seen.add(host)
                    result.append(Candidate(domain=host, provider=provider, source="weblist"))
            elif host not in seen:
                to_verify.append(host)

    checked = 0
    for host in dict.fromkeys(to_verify):  # dedupe, preserve order
        if checked >= verify_limit:
            break
        checked += 1
        if pause_s:
            sleep(pause_s)
        provider = detect_newsletter_in_page(fetch(f"https://{host}/") or "")
        if provider and host not in seen:
            seen.add(host)
            result.append(Candidate(domain=host, provider=provider, source="weblist-custom"))
    return result
