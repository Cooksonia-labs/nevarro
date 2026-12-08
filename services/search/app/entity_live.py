"""Rich live entity capture from Substack's search payload.

`live_search` reduces the payload to Newsletters (name/domain/desc/subscribers);
the entity layer wants more. This parses the raw top/search payload into a full
`EntityGraph` — publications plus creators carrying **description** (author bio),
**image** (photo), and **social** links (userLinks + twitter). Used by `/search`
so an unknown creator resolves to a real profile, not just a name. Reuses
`live_discovery`'s paginated fetch, and caches the built graph per query.

Two creator sources are merged: every publication's `author_*` fields (bio + photo,
reliably present) and the `profileSearchResults` profiles (canonical name + social
links). `EntityGraph.add_creator` fills gaps, so one rich creator results.
"""

from __future__ import annotations

import time
from collections.abc import Callable

from .bounded import evict_to_cap
from .crawl.extract import normalize_domain
from .entities import Content, Creator, EntityGraph, Publication, slugify
from .live_discovery import (
    _DEFAULT_MAX_PAGES,
    _LIVE_BUDGET_S,
    JsonFetch,
    _clean,
    budgeted_fetch,
    iter_search_pages,
)

_CACHE_TTL_S = 600.0
_CACHE_MAX = 512
_cache: dict[str, tuple[float, EntityGraph]] = {}


def _publication_from_pub(pub: dict) -> Publication | None:
    subdomain = pub.get("subdomain")
    custom = pub.get("custom_domain")
    if not (custom or subdomain):
        return None
    domain = normalize_domain(custom or f"{subdomain}.substack.com")
    author = _clean(pub.get("author_name"))
    subs = pub.get("freeSubscriberCount") or pub.get("rankingDetailFreeSubscriberCount") or 0
    return Publication(
        id=domain,
        title=_clean(pub.get("name")) or (subdomain or domain.split(".")[0]),
        description=_clean(pub.get("hero_text") or pub.get("author_bio")),
        creator_id=slugify(author) if author else None,
        creator_name=author,
        domain=domain,
        signup_url=f"https://{domain}/",
        platform="substack",
        subscribers=int(subs) if isinstance(subs, (int, float)) else 0,
        source="live",
    )


def _creator_from_pub(pub: dict) -> Creator | None:
    name = _clean(pub.get("author_name"))
    if not name:
        return None
    return Creator(
        id=slugify(name), name=name, description=_clean(pub.get("author_bio")),
        image=pub.get("author_photo_url") or "", source="live",
    )


def _social_from_profile(profile: dict) -> tuple[tuple[str, str], ...]:
    social: list[tuple[str, str]] = []
    for link in profile.get("userLinks") or []:
        url = link.get("url")
        if url:
            social.append((link.get("type") or "link", url))
    screen = (profile.get("twitterAccount") or {}).get("screen_name")
    if screen:
        social.append(("twitter", f"https://x.com/{screen}"))
    return tuple(dict.fromkeys(social))


def _creator_from_profile(profile: dict) -> Creator | None:
    name = _clean(profile.get("name"))
    if not name:
        return None
    return Creator(
        id=slugify(name), name=name, description=_clean(profile.get("bio")),
        image=profile.get("photo_url") or "", social=_social_from_profile(profile), source="live",
    )


def _content_from_item(item: dict, pub: dict) -> Content | None:
    """A search item's `post` → a Content entity linked to its publication + creator."""
    post = item.get("post") or {}
    url = post.get("canonical_url")
    title = _clean(post.get("title"))
    if not url or not title:
        return None
    subdomain = pub.get("subdomain")
    custom = pub.get("custom_domain")
    domain = normalize_domain(custom or f"{subdomain}.substack.com") if (custom or subdomain) else None
    author = _clean(pub.get("author_name"))
    summary = _clean(post.get("truncated_body_text") or post.get("search_engine_description"))
    return Content(
        id=url,
        title=title,
        summary=summary[:300],
        url=url,
        publication_id=domain,
        creator_id=slugify(author) if author else None,
        published_at=post.get("post_date") or "",
        source="live",
    )


def parse_entity_graph(payload: dict) -> EntityGraph:
    """One top/search payload → an EntityGraph of creators + publications + content."""
    graph = EntityGraph()
    for item in payload.get("items", []) or []:
        pub = item.get("publication")
        if pub:
            creator = _creator_from_pub(pub)
            if creator:
                graph.add_creator(creator)
            publication = _publication_from_pub(pub)
            if publication:
                graph.add_publication(publication)
            content = _content_from_item(item, pub)
            if content:
                graph.add_content(content)
        for user in (item.get("context") or {}).get("users", []) or []:
            creator = _creator_from_profile(user)
            if creator:
                graph.add_creator(creator)
            primary = user.get("primary_publication")
            if primary:
                pub2 = _publication_from_pub({**primary, "author_name": user.get("name")})
                if pub2:
                    graph.add_publication(pub2)
        if item.get("type") == "profileSearchResults":
            for profile in item.get("results", []) or []:
                creator = _creator_from_profile(profile)
                if creator:
                    graph.add_creator(creator)
    return graph


def live_entity_graph(
    query: str,
    *,
    limit: int = 30,
    max_pages: int = _DEFAULT_MAX_PAGES,
    fetch: JsonFetch | None = None,
    now: Callable[[], float] = time.monotonic,
    budget_s: float = _LIVE_BUDGET_S,
) -> EntityGraph:
    """The entity graph Substack surfaces for `query`, right now — creators with
    real profiles + their publications. Paginates until it has `limit` publications,
    runs out of pages, or spends `budget_s` of wall clock; caches per query when
    anything landed. Never raises.

    **The budget is not optional decoration.** This walks the same upstream as
    `live_search`, which has been budgeted since #388 — but it was calling
    `iter_search_pages` with no fetcher, so it fell through to `_default_fetch`
    and its only bound was `max_pages` (15) times the hard per-page ceiling (8s).
    A slow upstream could therefore hold a `/search` request for two minutes,
    while the identical walk one module away gave up after three seconds.
    """
    q = query.strip()
    if not q:
        return EntityGraph()
    cached = _cache.get(q.lower())
    if cached and cached[0] > now():
        return cached[1]
    deadline = now() + max(0.0, budget_s)
    page_fetch = fetch or budgeted_fetch(deadline, now)
    graph = EntityGraph()
    for payload in iter_search_pages(q, max_pages=max_pages, fetch=page_fetch):
        graph.merge(parse_entity_graph(payload))
        if len(graph.publications) >= limit:
            break
        # Checked here as well as inside the fetcher, for the reason `live_search`
        # gives: an *injected* fetch (tests, and any future non-HTTP source)
        # bypasses `budgeted_fetch` entirely, so a budget enforced only there is
        # a budget that does not exist for exactly the callers most likely to
        # rely on it. The fetcher's copy is what stops a single slow page from
        # overrunning; this one stops the walk asking for another.
        if now() >= deadline:
            break
    # THE CACHE RULE, same as `live_search`'s. `iter_search_pages` swallows a
    # fetch failure and simply stops yielding, so a timeout on page one is
    # indistinguishable here from a query the upstream has nothing for — and this
    # cached both, identically, for the full ten minutes. That turned one
    # transient 429 into ten minutes of "this creator does not exist" for every
    # later searcher. An empty graph is never authoritative enough to keep.
    if graph.creators or graph.publications:
        evict_to_cap(_cache, _CACHE_MAX)
        _cache[q.lower()] = (now() + _CACHE_TTL_S, graph)
    return graph


def clear_cache() -> None:
    _cache.clear()
