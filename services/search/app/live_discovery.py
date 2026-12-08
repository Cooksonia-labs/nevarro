"""Live newsletter web search — the "search the web, don't hold a catalogue" leg.

A search engine doesn't keep a fixed catalogue; it goes and searches at query time.
This does that for newsletters: Substack's own search API (`/api/v1/top/search`)
returns, for ANY query, a JSON feed of publications with everything a result needs
— name, domain (custom or `{subdomain}.substack.com`), description, logo,
subscribers, author — in a few hundred milliseconds. We call it when the user
searches, so even a niche the crawler has never touched surfaces fresh, on-topic
newsletters. Results are blended with the local index and cached per query.

Deliberately resilient: `live_search` never raises. A network or parse failure
returns whatever landed plus a `LiveStatus` saying so — `unavailable` when nothing
landed, `degraded` when some pages did — so a slow or down Substack never breaks
discovery, and the caller can tell "found nothing" from "could not look".
"""

from __future__ import annotations

import logging
import time
from collections.abc import Callable
from html import unescape
from typing import Literal
from urllib.parse import quote

from .bounded import evict_to_cap
from .catalog import Newsletter
from .crawl.extract import normalize_domain
from .search import SearchHit

log = logging.getLogger("nevarro.search.live")

_API = "https://substack.com/api/v1/top/search"
_UA = "Mozilla/5.0 (compatible; NevarroNewsletterSearch/1.0; +https://nevarroapp.com)"

# A fetch takes a URL and returns the decoded JSON payload (injected in tests).
JsonFetch = Callable[[str], dict]

_CACHE_TTL_S = 600.0
# A partial (`degraded`) leg is cached far more briefly than a complete one: it is
# real data worth reusing for a burst of traffic, but it is also evidence the
# upstream is struggling, so we want to retry it soon rather than serve a
# truncated answer for ten minutes. A failed leg is never cached at all.
_PARTIAL_CACHE_TTL_S = 30.0
_CACHE_MAX = 512
_DEFAULT_MAX_PAGES = 15

# Wall-clock budget for the WHOLE live leg, not per page. Measured from Railway,
# a single Substack page costs ~1.5s median / ~2.9s p95 with a tail past 4s. A
# budget below ~3s therefore does not make the demo faster — it converts slow
# queries into empty ones. See the PR description for the n=16 sample.
_LIVE_BUDGET_S = 3.0
# Ceiling on any single page regardless of remaining budget, so a hung socket can
# never outlive the request even if the budget maths is wrong.
_HARD_PAGE_TIMEOUT_S = 8.0

_cache: dict[str, tuple[float, list[Newsletter], bool]] = {}
# domain -> (expiry, Newsletter), so a newsletter this leg surfaced can be
# resolved later by id alone.
#
# `/discover` blends these into its results, but `NewsletterResult` carries no
# `source`, so the client can't tell them from catalog rows and sends only the id
# when the user subscribes. `_catalog.by_id` then misses — the newsletter is not
# in the catalog, that's the point of the live leg — and the subscribe 404s
# before any provider signup is attempted. Since the subscribe lands seconds
# after the search that produced the row, remembering it by domain closes the
# gap without a second upstream call.
#
# Keyed on domain rather than query because the subscribe knows the id, not what
# was typed to find it.
_by_domain: dict[str, tuple[float, Newsletter]] = {}
_BY_DOMAIN_MAX = 4096
_client = None  # lazy, persistent (kept warm so repeat calls are ~sub-second)

# What happened to the live leg, so callers can tell "found nothing" apart from
# "could not look". Substack's search is a fuzzy feed that returns publications
# for even a nonsense query, so a live `ok` with zero results is vanishingly
# rare — an empty list is almost always `unavailable`, and rendering it as "no
# matches" tells the visitor something false.
LiveStatus = Literal["ok", "degraded", "unavailable"]


class LiveBudgetExceeded(Exception):
    """The wall-clock budget for the live leg ran out before this page."""


def _clean(text: str | None) -> str:
    return unescape(" ".join((text or "").split()))


def _publication_to_newsletter(pub: dict) -> Newsletter | None:
    """One Substack publication object → a Newsletter, or None if it has no usable
    domain. Prefers the publication's custom domain over its substack subdomain."""
    subdomain = pub.get("subdomain")
    custom = pub.get("custom_domain")
    if not (custom or subdomain):
        return None
    domain = normalize_domain(custom or f"{subdomain}.substack.com")
    name = _clean(pub.get("name")) or (subdomain or domain.split(".")[0])
    description = _clean(pub.get("hero_text") or pub.get("author_bio"))
    subscribers = pub.get("freeSubscriberCount") or pub.get("rankingDetailFreeSubscriberCount") or 0
    return Newsletter(
        name=name,
        domain=domain,
        signup_url=f"https://{domain}/",
        provider="substack",
        category="uncategorized",
        description=description,
        subscribers=int(subscribers) if isinstance(subscribers, (int, float)) else 0,
        author=_clean(pub.get("author_name")),
        source="live",
        logo_url=_clean(pub.get("logo_url")),
    )


def _iter_publications(payload: dict):
    """Every publication object referenced in a top/search payload — each result's
    own publication plus the publications of the people it surfaces."""
    for item in payload.get("items", []) or []:
        pub = item.get("publication")
        if pub:
            yield pub
        for user in (item.get("context") or {}).get("users", []) or []:
            primary = user.get("primary_publication")
            if primary:
                yield primary


def parse_publications(payload: dict) -> list[Newsletter]:
    """Newsletters from one top/search payload, deduped by publication id (a pub
    can appear both by subdomain and custom domain — the custom-domain form wins)."""
    # A publication can appear more than once (a slim `primary_publication` with
    # just a subdomain, and a full `publication` with the custom domain + bio). Key
    # by id and MERGE — fill each missing field from whichever record has it — so we
    # keep both the custom domain and the description.
    _MERGE_FIELDS = (
        "custom_domain", "subdomain", "name", "hero_text", "author_bio",
        "author_name", "freeSubscriberCount", "rankingDetailFreeSubscriberCount",
    )
    by_id: dict[object, dict] = {}
    order: list[object] = []
    for pub in _iter_publications(payload):
        key = pub.get("id") or pub.get("subdomain") or pub.get("custom_domain")
        if key is None:
            continue
        if key not in by_id:
            by_id[key] = dict(pub)
            order.append(key)
        else:
            existing = by_id[key]
            for field in _MERGE_FIELDS:
                if not existing.get(field) and pub.get(field):
                    existing[field] = pub[field]
    out: list[Newsletter] = []
    for key in order:
        nl = _publication_to_newsletter(by_id[key])
        if nl:
            out.append(nl)
    return out


def _fetch_page(url: str, timeout: float) -> dict:
    """One page of the feed, with an explicit per-request timeout.

    Not a `JsonFetch` — it takes two arguments and is only ever called by
    `_default_fetch` and `_budgeted_fetch`, which are.
    """
    global _client
    if _client is None:
        import httpx

        _client = httpx.Client(
            timeout=_HARD_PAGE_TIMEOUT_S,
            follow_redirects=True,
            headers={"User-Agent": _UA, "Accept": "application/json"},
        )
    res = _client.get(url, timeout=timeout)
    res.raise_for_status()
    return res.json()


def _default_fetch(url: str) -> dict:
    """A plain `JsonFetch`: one page at the hard ceiling.

    Deliberately one-argument. This briefly took an optional `timeout` so the
    budget-aware path could reuse it, which made one callable serve two shapes —
    `iter_search_pages` calls it with one argument, `_budgeted_fetch` called it
    with two. That was safe only by the accident of the parameter having a
    default, and it meant `JsonFetch` no longer described the function it is the
    default for. Same condition as the connection bugs in
    `followups/a-double-must-be-able-to-fail.md`, so it is split rather than
    widened: widening the alias would force every injected test double to accept
    a timeout it never uses.
    """
    return _fetch_page(url, _HARD_PAGE_TIMEOUT_S)


def budgeted_fetch(deadline: float, now: Callable[[], float]) -> JsonFetch:
    """A fetcher whose per-request timeout is whatever is left of the budget.

    A fixed page timeout inside a wall-clock budget means the budget never binds:
    the request keeps running past the deadline and the caller only notices once
    it returns. Deriving the timeout from `deadline - now()` is what makes the
    budget real.

    Public because `entity_live` needs the same guarantee on the same upstream.
    It was private, so the entity leg shipped with `_default_fetch` and no budget
    at all — the machinery to bound it already existed one module away.
    """

    def fetch(url: str) -> dict:
        remaining = deadline - now()
        if remaining <= 0:
            raise LiveBudgetExceeded()
        return _fetch_page(url, min(_HARD_PAGE_TIMEOUT_S, remaining))

    return fetch


# Retained so existing call sites and tests keep working; `budgeted_fetch` is
# the name to use.
_budgeted_fetch = budgeted_fetch


def close_client() -> None:
    """Release the warm HTTP client and its connection pool.

    Called from the app lifespan on shutdown. Nothing closed it before, which in
    a single-process container is untidy rather than harmful — but it meant
    there was no teardown path at all, so the first thing that genuinely needed
    one would have had nowhere to hook in.
    """
    global _client
    if _client is not None:
        try:
            _client.close()
        finally:
            _client = None


def iter_search_pages(query: str, *, max_pages: int, fetch: JsonFetch | None = None):
    """Yield each page of the Substack top/search feed for `query`, following the
    cursor. Stops at `max_pages`, when the feed is exhausted, or on a fetch error
    (yielding whatever pages came before). Callers may stop early (break) once they
    have enough. Shared by `live_search` (newsletters) and the entity capture."""
    fetch = fetch or _default_fetch
    cursor: str | None = None
    for _ in range(max(1, max_pages)):
        url = f"{_API}?query={quote(query.strip())}&fromSuggestedSearch=false"
        if cursor:
            url += f"&cursor={quote(cursor)}"
        try:
            payload = fetch(url)
        except Exception:
            log.warning("live page fetch failed for %r", query, exc_info=True)
            return
        yield payload
        cursor = payload.get("nextCursor")
        if not cursor:
            return


def live_search(
    query: str,
    *,
    limit: int = 30,
    max_pages: int = _DEFAULT_MAX_PAGES,
    fetch: JsonFetch | None = None,
    now: Callable[[], float] = time.monotonic,
    budget_s: float = _LIVE_BUDGET_S,
) -> tuple[list[Newsletter], LiveStatus]:
    """Newsletters Substack surfaces for `query`, right now, plus what happened.

    Keeps paginating (each page ~20) until it has `limit` results, runs out of
    pages, hits `max_pages`, or spends `budget_s` of wall clock; dedupes by
    domain, caches per query, and never raises.

    Returns `(newsletters, status)`:

    - ``ok``          — the leg ran to a natural stop (feed exhausted, limit
                        filled, or page cap reached).
    - ``degraded``    — at least one page landed, then it failed or ran out of
                        budget. The results are real but truncated.
    - ``unavailable`` — nothing landed. **Callers must not render this as "no
                        results"**; we did not manage to look.

    The status exists because the bare list cannot distinguish "Substack has
    nothing" from "Substack did not answer", and the two want opposite copy.
    """
    q = query.strip()
    if not q:
        return [], "ok"
    cached = _cache.get(q.lower())
    if cached and cached[0] > now():
        _expiry, data, complete = cached
        # Reuse the cache when it already has enough, or when it's all there is.
        if complete or len(data) >= limit:
            return data[:limit], "ok"

    deadline = now() + max(0.0, budget_s)
    page_fetch = fetch or _budgeted_fetch(deadline, now)

    seen: set[str] = set()
    ordered: list[Newsletter] = []
    cursor: str | None = None
    pages = 0
    broke = False  # a page failed, or the budget ran out
    exhausted = False  # the feed itself ended

    for _ in range(max(1, max_pages)):
        # Checked here as well as inside the fetcher so an *injected* fetch (tests,
        # and any future non-HTTP source) is still bounded by the same budget.
        if now() >= deadline:
            broke = True
            break
        url = f"{_API}?query={quote(q)}&fromSuggestedSearch=false"
        if cursor:
            url += f"&cursor={quote(cursor)}"
        try:
            payload = page_fetch(url)
        except Exception:
            log.warning("live page %d failed for %r (have %d)", pages + 1, q, len(ordered))
            broke = True
            break
        pages += 1
        for nl in parse_publications(payload):
            if nl.domain in seen:
                continue
            seen.add(nl.domain)
            ordered.append(nl)
        cursor = payload.get("nextCursor")
        if not cursor:
            exhausted = True
            break
        if len(ordered) >= limit:
            break

    if not broke:
        status: LiveStatus = "ok"
    elif pages:
        status = "degraded"
    else:
        status = "unavailable"

    # THE CACHE RULE. `complete` previously read `cursor is None`, which is also
    # true when page 1 raises before assigning a cursor — so a transient timeout
    # or a 429 was stored as an authoritative complete empty result for the full
    # TTL, and every later request for that query answered "no matches" instantly
    # until the entry expired or the process restarted. A leg that produced
    # nothing is never cached; a partial one is cached briefly and never as
    # complete.
    if status != "unavailable":
        evict_to_cap(_cache, _CACHE_MAX)
        ttl = _CACHE_TTL_S if status == "ok" else _PARTIAL_CACHE_TTL_S
        _cache[q.lower()] = (now() + ttl, ordered, exhausted and not broke)
    # Remember every row we are about to hand out, including a partial leg's —
    # the user can subscribe to anything they were shown.
    remember_domains(ordered, now=now)
    return ordered[:limit], status


def remember_domains(
    newsletters: list[Newsletter], *, now: Callable[[], float] = time.monotonic
) -> None:
    """Index newsletters by domain so `by_domain` can resolve them at subscribe
    time. Same TTL as a complete query cache entry."""
    evict_to_cap(_by_domain, _BY_DOMAIN_MAX)
    expiry = now() + _CACHE_TTL_S
    for nl in newsletters:
        _by_domain[normalize_domain(nl.domain)] = (expiry, nl)


def by_domain(
    domain: str, *, now: Callable[[], float] = time.monotonic
) -> Newsletter | None:
    """A newsletter this leg surfaced recently, or None. Never fetches."""
    entry = _by_domain.get(normalize_domain(domain))
    if entry is None:
        return None
    expiry, newsletter = entry
    if expiry <= now():
        _by_domain.pop(normalize_domain(domain), None)
        return None
    return newsletter


def blend(local: list[SearchHit], live: list[Newsletter], limit: int) -> list[SearchHit]:
    """Merge live results into local ones: local (enriched, ranked) lead; live fill
    the gaps for domains not already present. Live hits sort just below the weakest
    local hit, so a query with strong local matches keeps them on top while a niche
    with no local matches is answered entirely by the live web."""
    have = {normalize_domain(h.newsletter.domain) for h in local}
    base = min((h.score for h in local), default=0.5)
    out = list(local)
    for i, nl in enumerate(live):
        domain = normalize_domain(nl.domain)
        if domain in have:
            continue
        have.add(domain)
        out.append(SearchHit(newsletter=nl, score=round(base * 0.9 - i * 0.001, 6)))
    return out[:limit]


def substack_newsletter_for(domain: str) -> Newsletter | None:
    """A `*.substack.com` domain → a Newsletter, without any cache or network.

    The memo above covers the normal case, but it is per-process and expires, so
    a subscribe served by another instance or arriving late would still 404. A
    Substack subdomain is unambiguous — the provider is known from the domain
    itself, and that is the only field `attempt_signup` needs — so this last
    resort keeps the dominant case working with no state at all.

    Deliberately not generalised to custom domains: those cannot be attributed
    to a provider by inspection, and guessing one would hand `attempt_signup` a
    handler that silently does not apply.
    """
    normalized = normalize_domain(domain)
    if not normalized.endswith(".substack.com"):
        return None
    subdomain = normalized.removesuffix(".substack.com")
    if not subdomain or "." in subdomain:
        return None
    return Newsletter(
        name=subdomain.replace("-", " ").title(),
        domain=normalized,
        signup_url=f"https://{normalized}/",
        provider="substack",
        category="uncategorized",
        description="",
        source="live",
    )


def clear_cache() -> None:
    _cache.clear()
    _by_domain.clear()
