"""Harvest sources + the orchestrator that runs them.

Two kinds of source:

- **Listing pages** (`SOURCES`) — a platform's discovery page whose HTML links to
  many newsletters (Ghost's explore). `parse_listing` extracts them generically.
- **Per-topic search** (`harvest_topic_searches`) — the important one for breadth.
  Fixed browse categories only cover ~18 topics, so the long tail (wine, chess,
  cricket, quantum computing, aviation…) got nothing. Searching each topic on the
  platform (`substack.com/search/{topic}`) surfaces newsletters for ANY niche —
  each query returns dozens. This is what replaces DuckDuckGo's open-web breadth.

Both reuse the same link-extraction parsing, so a page that 404s or renders via
JavaScript simply yields few candidates rather than breaking.
"""

from __future__ import annotations

import time
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from urllib.parse import quote, urlparse

from .base import Candidate, parse_listing

# A fetcher returns a page's HTML, or "" for anything not usable.
Fetch = Callable[[str], str]


@dataclass(frozen=True)
class SourceConfig:
    name: str
    urls: tuple[str, ...]


# Substack's own category discovery pages. These surface the top / most-active
# newsletters *per category* — a set that overlaps but isn't identical to per-topic
# search (a "wine" search and the Food category page find different publications),
# and they're dense: live probes returned 36 (Business) and 58 (Culture) each. The
# slugs are Substack's stable public categories; a slug that ever 404s simply yields
# nothing, so the list is safe to keep broad.
_SUBSTACK_CATEGORIES: tuple[str, ...] = (
    "technology", "business", "finance", "culture", "news", "politics", "food",
    "health", "health-politics", "science", "sports", "art", "music", "faith",
    "climate", "literature", "education", "philosophy", "parenting", "comics",
    "humor", "travel", "design", "crypto",
)

# Listing pages whose HTML references many newsletters (server-rendered anchors or
# a JS-hydrated blob). Ghost's explore is cross-platform; Substack's category pages
# add breadth beyond keyword search. All are rendered by the harvest's headless
# fetcher, so client-rendered lists still yield.
SOURCES: tuple[SourceConfig, ...] = (
    SourceConfig("ghost", ("https://ghost.org/explore/",)),
    SourceConfig(
        "substack-category",
        tuple(f"https://substack.com/discover/category/{c}" for c in _SUBSTACK_CATEGORIES),
    ),
)

# Platforms whose on-site search returns newsletters for an arbitrary topic. The
# search results are client-rendered, so these need the headless render fetcher.
# (beehiiv/kit gate their discovery behind internal routing that exposes no
# platform subdomains to extract, so they can't be harvested by on-site search —
# their newsletters are only captured opportunistically when another crawled page
# links to them. Substack + Ghost are what yield directly.)
_SEARCH_TEMPLATES: tuple[tuple[str, str], ...] = (
    ("substack", "https://substack.com/search/{q}"),
)

# A broad topic vocabulary driven through per-topic search so the catalog gains
# real coverage of the long tail, not just a handful of browse categories. Tunable
# — add a topic and the next crawl harvests newsletters for it.
HARVEST_TOPICS: tuple[str, ...] = (
    "news", "politics", "geopolitics", "world affairs", "economics", "business",
    "finance", "investing", "personal finance", "stocks", "options trading",
    "macro", "fintech", "private equity", "crypto", "web3", "startups",
    "venture capital", "entrepreneurship", "marketing", "sales", "saas",
    "ecommerce", "product management", "leadership", "careers", "remote work",
    "productivity", "technology", "artificial intelligence", "machine learning",
    "ai safety", "prompt engineering", "data science", "data engineering",
    "software engineering", "web development", "devops", "developer tools",
    "open source", "robotics", "semiconductors", "cloud computing", "cybersecurity",
    "quantum computing", "biotech", "science", "astronomy", "neuroscience",
    "genetics", "mathematics", "space", "physics", "chemistry", "climate",
    "renewable energy", "electric vehicles", "sustainability", "health", "fitness",
    "nutrition", "longevity", "biohacking", "mental health", "medicine",
    "womens health", "psychology", "philosophy", "spirituality", "history",
    "books", "writing", "poetry", "linguistics", "language learning", "culture",
    "art", "design", "typography", "photography", "film", "filmmaking",
    "television", "animation", "anime", "comics", "music", "k-pop", "podcasting", "gaming",
    "esports", "game development", "indie games", "board games", "tabletop games",
    "poker", "chess", "sports", "football", "basketball", "soccer", "baseball",
    "cricket", "tennis", "golf", "hockey", "boxing", "mma", "formula 1",
    "motorsport", "running", "cycling", "hiking", "climbing", "surfing", "skiing",
    "food", "cooking", "baking", "vegan", "coffee", "wine", "whisky", "cocktails",
    "travel", "aviation", "aircraft", "airlines", "aerospace", "fashion",
    "streetwear", "sneakers", "watches", "luxury", "beauty", "interior design",
    "architecture", "home decor", "gardening", "houseplants", "cars",
    "real estate", "parenting", "relationships", "pets", "dogs", "law",
    "education", "journalism", "media", "urbanism", "activism", "true crime",
    "comedy", "religion", "self improvement",
)


def harvest_source(
    cfg: SourceConfig,
    fetch: Fetch,
    *,
    pause_s: float = 0.0,
    sleep: Callable[[float], None] = time.sleep,
) -> list[Candidate]:
    """Harvest one source's listing URLs. When `pause_s` > 0 (a multi-URL source
    like Substack's category pages), pace between fetches and retry a page that
    comes back empty once — the same throttle politeness as per-topic search, so a
    rate-limited render doesn't silently drop that page's whole listing."""
    out: list[Candidate] = []
    first = True
    for url in cfg.urls:
        if not first and pause_s:
            sleep(pause_s)
        first = False
        cands = parse_listing(fetch(url) or "", urlparse(url).netloc, cfg.name)
        if not cands and pause_s:  # likely throttled/slow render — one retry
            sleep(pause_s * 3)
            cands = parse_listing(fetch(url) or "", urlparse(url).netloc, cfg.name)
        out.extend(cands)
    return out


def harvest_all(
    fetch: Fetch,
    sources: Iterable[SourceConfig] = SOURCES,
    *,
    pause_s: float = 0.0,
    sleep: Callable[[float], None] = time.sleep,
) -> list[Candidate]:
    """Run every listing source, deduped by domain (first source wins)."""
    seen: set[str] = set()
    result: list[Candidate] = []
    for cfg in sources:
        for candidate in harvest_source(cfg, fetch, pause_s=pause_s, sleep=sleep):
            if candidate.domain in seen:
                continue
            seen.add(candidate.domain)
            result.append(candidate)
    return result


def harvest_topic_searches(
    fetch: Fetch,
    topics: Iterable[str] = HARVEST_TOPICS,
    templates: Iterable[tuple[str, str]] = _SEARCH_TEMPLATES,
    *,
    pause_s: float = 2.0,
    sleep: Callable[[float], None] = time.sleep,
) -> list[Candidate]:
    """Search each platform for each topic; dedupe by domain across all of it.
    This is the long-tail breadth engine — any topic surfaces its newsletters.

    Politeness matters here: hammering the platform's search rate-limits it, and a
    throttled search renders an *empty* result page — silently losing that whole
    topic's coverage. So we pause between searches and, when a search comes back
    empty (the throttle signature), retry it once after a longer pause."""
    seen: set[str] = set()
    result: list[Candidate] = []
    first = True
    for provider, template in templates:
        for topic in topics:
            if not first:
                sleep(pause_s)
            first = False
            url = template.format(q=quote(topic))
            source = f"{provider}:search"
            cands = parse_listing(fetch(url) or "", urlparse(url).netloc, source)
            if not cands:  # likely throttled/slow render — one retry
                sleep(pause_s * 3)
                cands = parse_listing(fetch(url) or "", urlparse(url).netloc, source)
            for candidate in cands:
                if candidate.domain in seen:
                    continue
                seen.add(candidate.domain)
                result.append(candidate)
    return result


def harvest_everything(
    fetch: Fetch, *, pause_s: float = 2.0, sleep: Callable[[float], None] = time.sleep
) -> list[Candidate]:
    """Listing sources + per-topic search, deduped by domain."""
    seen: set[str] = set()
    result: list[Candidate] = []
    listing = harvest_all(fetch, pause_s=pause_s, sleep=sleep)
    searches = harvest_topic_searches(fetch, pause_s=pause_s, sleep=sleep)
    for candidate in [*listing, *searches]:
        if candidate.domain in seen:
            continue
        seen.add(candidate.domain)
        result.append(candidate)
    return result
