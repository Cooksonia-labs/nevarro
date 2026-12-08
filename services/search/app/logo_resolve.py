"""Keep every newsletter's logo resolved, without anyone running anything.

The API's `GET /logo` proxy resolves a mark from public favicon *caches* (Google
s2, DuckDuckGo ip3). Those cover most domains but have nothing for a stubborn
minority — Substack-hosted titles especially — and the client then falls back to
an initials chip. PR #327 closed that gap with a **one-shot** script, which means
a newsletter added tomorrow gets whatever the caches happen to hold, forever.

This module is the standing version of that script: a bounded sweep that finds
domains with no usable logo, resolves one, and records the verdict. It also
re-checks logos it already has, so a URL that rots repairs itself.

Two design points worth keeping:

- **Failures back off.** The crawler's enrichment pass selects on `enriched_at IS
  NULL`, so a permanently-dead domain is re-fetched on every run, forever, with no
  counter. Logo resolution has a *known* permanent tail (some newsletters publish
  no icon anywhere), so a miss records an attempt and the next try is pushed out
  exponentially.
- **Every network call is injected.** The resolvers and the sweep are driven by
  callables, so the whole policy is unit-tested with no network and no clock.
"""

from __future__ import annotations

import logging
import re
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from urllib.parse import quote, urljoin, urlparse

from .logo_store import LogoRow, LogoStore

log = logging.getLogger("nevarro.search.logos")

# How long a *resolved* logo is trusted before we re-check that it still loads.
RECHECK_AFTER = timedelta(days=30)
# Longest we ever wait before retrying a domain we failed to resolve.
MAX_BACKOFF = timedelta(days=30)

# Bump when a change to the resolvers could turn a past miss into a hit.
#
# The backoff below is built for a *permanent* tail — publications that publish no
# icon anywhere — and pushes a repeat failure out to 30 days. That is right for
# them and wrong for everyone else the moment we improve the resolver: production
# swept the catalog once, mostly failed, and then reported `scanned: 0` for days
# on end, so a fix would have taken a month to reach the domains it fixed. A row
# written by an older resolver is therefore due again regardless of its backoff.
#
# History: 1 = the first versioned resolver, which also taught `extract_icon`
# about publisher CDNs (`PUBLISHER_CDN_HOSTS`).
RESOLVER_VERSION = 1
# Domains touched per sweep. Each one can cost an HTTP round trip or two, and the
# fetcher is politeness-paced, so this bounds a sweep to minutes, not hours.
SWEEP_LIMIT = 200

_SUBSTACK_API = "https://substack.com/api/v1/top/search"


# --- backoff + selection (pure) ----------------------------------------------


def backoff_for(attempts: int) -> timedelta:
    """Wait before retrying a domain that has failed `attempts` times.

    Doubles each time — 1, 2, 4, 8, 16 days — and caps at `MAX_BACKOFF`, so the
    handful of newsletters that publish no icon anywhere cost one request a month
    instead of one per sweep.
    """
    if attempts <= 0:
        return timedelta(days=1)
    return min(timedelta(days=2**attempts), MAX_BACKOFF)


def is_due(row: LogoRow | None, now: datetime) -> bool:
    """Whether this domain should be looked at in this sweep."""
    if row is None or row.checked_at is None:
        return True  # never attempted
    age = now - row.checked_at
    if row.logo_url:
        return age >= RECHECK_AFTER  # self-heal re-check
    # A miss recorded by an older resolver says nothing about what this one would
    # find, so it does not get to hold a domain in backoff. See RESOLVER_VERSION.
    if row.resolver_version < RESOLVER_VERSION:
        return True
    return age >= backoff_for(row.attempts)


def select_due(
    newsletters, state: dict[str, LogoRow], now: datetime, limit: int = SWEEP_LIMIT
) -> list:
    """The newsletters this sweep should work on, never-tried ones first, then
    whatever has gone longest without a look."""
    due = [n for n in newsletters if is_due(state.get(n.domain), now)]
    epoch = datetime.min.replace(tzinfo=timezone.utc)
    due.sort(key=lambda n: (state.get(n.domain) is not None, _checked_at(state, n.domain, epoch)))
    return due[:limit]


def _checked_at(state: dict[str, LogoRow], domain: str, default: datetime) -> datetime:
    row = state.get(domain)
    return row.checked_at if row and row.checked_at else default


# --- resolvers ----------------------------------------------------------------


def _bare_host(value: str) -> str:
    return (value or "").strip().lower().removeprefix("www.")


# Publisher CDNs the API is willing to fetch a stored logo from, mirroring
# `PUBLISHER_CDN_HOSTS` in `apps/api/src/routes/logo.ts`.
#
# **These two lists must stay identical, and a test asserts it.** They were not:
# the API accepted `substackcdn.com` while this module dropped it, so every
# Substack-hosted publication whose name search missed had its real 180px
# apple-touch-icon discarded here — by the *stricter* half of a pair whose whole
# job is to agree. Nine of the catalog's live logo misses were that one gap.
PUBLISHER_CDN_HOSTS = frozenset({"substackcdn.com"})


def fetchable_by_api(url: str, domain: str) -> bool:
    """Whether the API would actually fetch this URL if we stored it.

    Two ways in, matching `allowedPublisherLogoUrl`: the newsletter's own domain
    (or a subdomain), or a known publisher CDN. Anything else is dropped here
    rather than stored and silently ignored downstream.
    """
    host = _bare_host(urlparse(url).netloc)
    if not host:
        return False
    return host in PUBLISHER_CDN_HOSTS or same_site(url, domain)


def same_site(url: str, domain: str) -> bool:
    """Whether `url` is served by `domain` itself (or a subdomain of it)."""
    host = _bare_host(urlparse(url).netloc)
    root = _bare_host(domain)
    return bool(host) and bool(root) and (host == root or host.endswith(f".{root}"))


_LINK_RE = re.compile(r"<link\b[^>]*>", re.IGNORECASE)
_META_RE = re.compile(r"<meta\b[^>]*>", re.IGNORECASE)
_ATTR_RE = re.compile(r"""(\w[\w:-]*)\s*=\s*["']([^"']*)["']""")

# Bigger is better, and an apple-touch-icon is a deliberately-made 180px+ mark
# where `rel="icon"` is often the 16px favicon we already reject downstream.
_APPLE_TOUCH_RANK = 10_000


def _attrs(tag: str) -> dict[str, str]:
    return {k.lower(): v for k, v in _ATTR_RE.findall(tag)}


def _declared_size(sizes: str) -> int:
    """Largest edge declared in a `sizes` attribute ("180x180", "16x16 32x32")."""
    best = 0
    for token in (sizes or "").lower().split():
        head = token.split("x")[0]
        if head.isdigit():
            best = max(best, int(head))
    return best


def extract_icon(html: str, domain: str) -> str | None:
    """The best icon a page declares about itself, as an absolute URL.

    Pure, so it is tested from fixture HTML — same shape as `enrich.extract_meta`.
    Returns `None` when the page declares nothing usable, or when the only
    candidates live on a host the API would refuse (see `fetchable_by_api`).
    """
    if not html:
        return None
    base = f"https://{_bare_host(domain)}/"
    candidates: list[tuple[int, str]] = []

    for tag in _LINK_RE.findall(html):
        attrs = _attrs(tag)
        rel = attrs.get("rel", "").lower()
        href = attrs.get("href", "").strip()
        if not href or "mask-icon" in rel:
            continue
        if "apple-touch-icon" in rel:
            candidates.append((_APPLE_TOUCH_RANK + _declared_size(attrs.get("sizes", "")), href))
        elif "icon" in rel:
            candidates.append((_declared_size(attrs.get("sizes", "")), href))

    for tag in _META_RE.findall(html):
        attrs = _attrs(tag)
        if (attrs.get("property") or attrs.get("name") or "").lower() == "og:image":
            content = attrs.get("content", "").strip()
            if content:
                # Usually a wide banner rather than a square mark — last resort.
                candidates.append((-1, content))

    for _rank, href in sorted(candidates, key=lambda c: c[0], reverse=True):
        # Some sites emit protocol-relative or double-slashed hrefs.
        url = urljoin(base, href.replace("////", "//"))
        if url.startswith("https://") and fetchable_by_api(url, domain):
            return url
    return None


def substack_logo(name: str, domain: str, fetch_json) -> str | None:
    """A Substack publication's own ~600px logo.

    Searched by name and then **confirmed by domain** — a name search alone
    happily returns a different newsletter with a similar title. Fixed upstream
    host, so this adds no SSRF surface.
    """
    if not name and not domain:
        return None
    query = quote(name or domain)
    payload = fetch_json(f"{_SUBSTACK_API}?query={query}&type=publication&page=0")
    if not isinstance(payload, dict):
        return None
    target = _bare_host(domain)
    for item in payload.get("items") or []:
        pub = item.get("publication") or {}
        logo = pub.get("logo_url")
        if not logo:
            continue
        custom = _bare_host(pub.get("custom_domain") or "")
        subdomain = (pub.get("subdomain") or "").strip().lower()
        if custom == target or (subdomain and f"{subdomain}.substack.com" == target):
            return logo
    return None


class FailureReason:
    """Why a resolution found nothing. A closed set of names, not free text.

    This exists because the sweep spent eight days in production logging
    `resolved: 2, failed: 39` — a number that cannot distinguish "these
    publications have no icon" (correct, permanent, back off) from "we could not
    reach their pages at all" (an environment problem, and no evidence about the
    publisher whatsoever). The same code resolved 87 of 215 domains when run from
    a laptop, so the two readings implied completely different work, and nothing
    stored said which.
    """

    NO_DOMAIN = "no_domain"
    #: The publisher's page could not be fetched: non-2xx, non-HTML, robots
    #: disallow, timeout, or a refused connection. `build_polite_fetcher` flattens
    #: all of those to `""`, so this cannot be narrowed further from here — but it
    #: is already the distinction that matters, because it is *not* a statement
    #: about whether the publisher has a logo.
    PAGE_UNREACHABLE = "page_unreachable"
    #: The page was fetched and parsed, and declared no icon we can use (including
    #: one only on a host the API would refuse — see `fetchable_by_api`).
    NO_ICON_DECLARED = "no_icon_declared"
    #: A resolver raised. Kept separate from a clean "nothing here".
    RESOLVER_ERROR = "resolver_error"


@dataclass(frozen=True)
class Resolution:
    """A resolved logo URL, or `None` plus the named reason it wasn't found."""

    url: str | None
    reason: str | None = None


def resolve_logo_detail(newsletter, *, fetch_json, fetch_html) -> Resolution:
    """First usable mark for a newsletter, with the reason when there is none.

    Substack first: it is a fixed-host JSON call that yields a real publisher
    logo, where the site's own HTML costs a page fetch and often only declares a
    favicon the size floor rejects anyway.
    """
    domain = _bare_host(newsletter.domain).split("/")[0]
    if not domain:
        return Resolution(None, FailureReason.NO_DOMAIN)

    errored = False
    try:
        found = substack_logo(getattr(newsletter, "name", ""), domain, fetch_json)
    except Exception:  # one broken publisher never sinks a sweep
        log.debug("substack logo resolver failed for %s", domain, exc_info=True)
        found, errored = None, True
    if found:
        return Resolution(found)

    try:
        html = fetch_html(f"https://{domain}/")
    except Exception:
        log.debug("page fetch failed for %s", domain, exc_info=True)
        return Resolution(None, FailureReason.PAGE_UNREACHABLE)

    # The polite fetcher returns "" for every kind of "we didn't get the page",
    # which is the reading we most need to keep apart from "no icon on the page".
    if not html:
        return Resolution(None, FailureReason.PAGE_UNREACHABLE)

    try:
        found = extract_icon(html, domain)
    except Exception:
        log.debug("icon extraction failed for %s", domain, exc_info=True)
        return Resolution(None, FailureReason.RESOLVER_ERROR)
    if found:
        return Resolution(found)

    return Resolution(
        None, FailureReason.RESOLVER_ERROR if errored else FailureReason.NO_ICON_DECLARED
    )


def resolve_logo(newsletter, *, fetch_json, fetch_html) -> str | None:
    """`resolve_logo_detail`'s URL alone, for callers that don't want the reason."""
    return resolve_logo_detail(newsletter, fetch_json=fetch_json, fetch_html=fetch_html).url


# --- the sweep ----------------------------------------------------------------


@dataclass
class SweepResult:
    scanned: int = 0
    resolved: int = 0  # had nothing, now has a logo
    verified: int = 0  # already had one, still loads
    healed: int = 0  # had a dead one, replaced it
    cleared: int = 0  # had a dead one, found no replacement
    failed: int = 0  # had nothing, still nothing
    #: `{FailureReason: count}` for this pass. The whole point of the log line:
    #: `failed: 39` is not actionable, `{'page_unreachable': 37}` is.
    reasons: dict[str, int] = field(default_factory=dict)

    def note(self, reason: str | None) -> None:
        key = reason or "unknown"
        self.reasons[key] = self.reasons.get(key, 0) + 1

    def as_dict(self) -> dict[str, object]:
        return {
            "scanned": self.scanned,
            "resolved": self.resolved,
            "verified": self.verified,
            "healed": self.healed,
            "cleared": self.cleared,
            "failed": self.failed,
            "reasons": dict(sorted(self.reasons.items())),
        }


def run_sweep(
    newsletters,
    store: LogoStore,
    *,
    now: datetime,
    fetch_json,
    fetch_html,
    image_ok,
    limit: int = SWEEP_LIMIT,
) -> SweepResult:
    """One pass: resolve what has no logo, re-check what does. Never raises."""
    state = store.load_state()
    result = SweepResult()

    for newsletter in select_due(newsletters, state, now, limit):
        domain = newsletter.domain
        result.scanned += 1
        existing = state.get(domain)
        had = bool(existing and existing.logo_url)

        try:
            if existing and existing.logo_url and image_ok(existing.logo_url):
                store.record_result(
                    domain, existing.logo_url, now=now, resolver_version=RESOLVER_VERSION
                )
                result.verified += 1
                continue
            outcome = resolve_logo_detail(
                newsletter, fetch_json=fetch_json, fetch_html=fetch_html
            )
            store.record_result(
                domain,
                outcome.url,
                now=now,
                reason=outcome.reason,
                resolver_version=RESOLVER_VERSION,
            )
            if outcome.url:
                result.healed += 1 if had else 0
                result.resolved += 0 if had else 1
            else:
                result.cleared += 1 if had else 0
                result.failed += 0 if had else 1
                result.note(outcome.reason)
        except Exception:  # a missing logo is a fallback chip, never a failed sweep
            log.warning("logo sweep failed for %s", domain, exc_info=True)

    return result


# --- production wiring --------------------------------------------------------

_ADVISORY_LOCK_KEY = 0x10609010  # one sweeper across replicas


def build_json_fetcher(timeout: float = 20.0, min_interval: float = 1.0):
    """Substack's API, paced.

    Every domain in a sweep queries the same host, so unlike the HTML fetcher —
    which spreads across hundreds of hosts — this one needs its own throttle to
    stay a good citizen.
    """
    import time

    import httpx

    client = httpx.Client(
        timeout=timeout,
        follow_redirects=True,
        headers={"User-Agent": _USER_AGENT, "Accept": "application/json"},
    )
    last = 0.0

    def fetch_json(url: str):
        nonlocal last
        gap = min_interval - (time.monotonic() - last)
        if gap > 0:
            time.sleep(gap)
        try:
            res = client.get(url)
        finally:
            last = time.monotonic()
        if res.status_code != 200:
            return None
        return res.json()

    return fetch_json


def build_image_checker(timeout: float = 20.0):
    """Whether a stored logo URL still serves an image. Any failure reads as
    'no longer usable', which puts the domain back through the resolvers."""
    import httpx

    client = httpx.Client(timeout=timeout, follow_redirects=True)

    def image_ok(url: str) -> bool:
        try:
            res = client.get(url)
        except Exception:
            return False
        return res.status_code == 200 and res.headers.get("content-type", "").lower().startswith(
            "image/"
        )

    return image_ok


_USER_AGENT = "NevarroNewsletterSearch/1.0 (+https://nevarroapp.com)"


def sweep_once(database_url: str | None, newsletters, *, limit: int = SWEEP_LIMIT) -> SweepResult:
    """Take the advisory lock and run one sweep. Never raises.

    The lock means that when the service runs more than one replica, exactly one
    of them sweeps and the rest return immediately instead of duplicating every
    outbound request.
    """
    result = SweepResult()
    if not database_url or not newsletters:
        return result
    try:
        import psycopg

        from .crawl.sources.fetcher import build_polite_fetcher
        from .logo_store import PostgresLogoStore

        with psycopg.connect(database_url, autocommit=True) as conn:
            with conn.cursor() as cur:
                cur.execute("SELECT pg_try_advisory_lock(%s)", (_ADVISORY_LOCK_KEY,))
                row = cur.fetchone()
                if not (row and row[0]):
                    log.info("logo sweep skipped — another replica holds the lock")
                    return result
            try:
                result = run_sweep(
                    newsletters,
                    PostgresLogoStore(conn),
                    now=datetime.now(timezone.utc),
                    fetch_json=build_json_fetcher(),
                    # Honours robots.txt and paces per host; returns "" on any
                    # problem rather than raising.
                    fetch_html=build_polite_fetcher(),
                    image_ok=build_image_checker(),
                    limit=limit,
                )
            finally:
                with conn.cursor() as cur:
                    cur.execute("SELECT pg_advisory_unlock(%s)", (_ADVISORY_LOCK_KEY,))
    except Exception:
        log.warning("logo sweep failed", exc_info=True)
    return result
