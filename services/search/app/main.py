"""FastAPI app: the newsletter search service the web calls directly.

Endpoints:
  GET  /health                  — liveness, no auth.
  GET  /discover?q=&limit=       — ranked newsletter search (requires a session).
  GET  /discover/public?q=       — anonymous, rate-limited demo search (landing page).
  POST /subscribe                — remember a subscription (requires a session).
  POST /unsubscribe              — forget a subscription (requires a session).
  GET  /subscriptions            — the user's subscribed newsletter ids.
"""

from __future__ import annotations

import re

import asyncio
import logging
import sys
import time
from contextlib import asynccontextmanager, suppress
from datetime import datetime, timezone

from fastapi import BackgroundTasks, Depends, FastAPI, HTTPException, Query, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from . import __version__
from .alerts import AlertStore
from .analytics import DISCOVERY_THRESHOLD
from .auth import Session, require_session
from .bounded import evict_to_cap
from .catalog import Newsletter, load_seed_catalog
from .citations import apply_pagerank
from .config import assert_production_ready, get_settings
from .entities import EntityGraph, EntityType
from .entity_backfill import build_entity_graph
from .entity_index import EntitySearchIndex
from .entity_live import live_entity_graph
from .intent import classify_intent
from .interpret import (
    COUNTERS,
    NullInterpreter,
    build_interpreter,
    sanitize,
    to_entry,
)
from .latency import LATENCY, measure
from .lexicon import Lexicon, load_seed_lexicon, negative_entry
from .db import (
    get_alert_store,
    get_analytics_store,
    get_entity_store,
    get_lexicon_store,
    get_subscription_store,
    get_user_inbound_address,
    get_user_subscribed_sender_ids,
    get_web_search_provider,
)
from .embeddings import Model2VecEmbedder
from .http_client import post_form
from .ratelimit import FixedWindowLimiter
from .live_discovery import blend as blend_live
from .live_discovery import by_domain as live_by_domain
from .live_discovery import close_client as close_live_client
from .live_discovery import LiveStatus, live_search, substack_newsletter_for
from .logo_resolve import sweep_once
from .trending import TrendDigest, refresh_once
from .logo_store import record_logos
from .rewrite import rewrite_query
from .search import NewsletterSearchIndex
from .signup import SignupOutcome, attempt_signup
from .subscriptions import SubscriptionStore
from .web_search import NullWebSearchProvider, WebSearchError, WebSearchProvider, clean_name

settings = get_settings()
# At import time, before FastAPI is constructed and before uvicorn binds a port:
# a service with an unsafe production config must not reach the point of
# accepting a request. The Node API does the same at its entrypoint.
assert_production_ready(settings)

_LOG_HANDLER_NAME = "nevarro.search.stdout"


def _configure_logging(level_name: str) -> None:
    """Give this service's own loggers somewhere to write.

    Nothing ever did this. `basicConfig` is called in `app/crawl/run.py`, a CLI
    entrypoint, and nowhere in the served app — so in production every
    `logger.info` in this service was **discarded**, and `logger.warning` and
    `logger.exception` reached stderr only through `logging.lastResort`, which
    emits the bare message with no timestamp, no level and no logger name.

    That is the mechanism behind "armed three times, silently learning nothing".
    The lines that would have said which of the four possible meanings applied —
    which index won, whether an interpreter was built and with what provider, how
    many learned entries loaded, what each query resolved to — were never
    emitted at all, so the only observable was `lexicon_size`.

    Two details are load-bearing:

    * The level goes on the `nevarro` logger, **not** on root. Root at INFO also
      turns on httpx, psycopg and the huggingface downloader, and a log nobody
      can read is worth about as much as no log.
    * A bad `LOG_LEVEL` falls back to INFO rather than raising or leaving the
      service at WARNING — the second would silently restore the blindness this
      exists to remove.

    Verified against a real uvicorn boot: uvicorn configures only its own
    `uvicorn.*` loggers, leaves root alone, and does it before importing this
    module, so this handler survives and the access log is not duplicated
    (`uvicorn.access` does not propagate).
    """
    level = getattr(logging, level_name.upper(), None)
    if not isinstance(level, int):
        level = logging.INFO
    root = logging.getLogger()
    if not any(getattr(h, "name", None) == _LOG_HANDLER_NAME for h in root.handlers):
        handler = logging.StreamHandler(sys.stdout)
        handler.name = _LOG_HANDLER_NAME
        handler.setFormatter(
            logging.Formatter("%(asctime)s %(levelname)-8s %(name)s: %(message)s")
        )
        root.addHandler(handler)
    logging.getLogger("nevarro").setLevel(level)


_configure_logging(settings.log_level)
logger = logging.getLogger("nevarro.search")

# Grace period before the first sweep so it never competes with catalog + index
# construction on a cold boot.
_LOGO_SWEEP_FIRST_DELAY_S = 60
# Same reason, and staggered off the logo sweep so a cold boot never runs both
# outbound jobs at once.
_TREND_FIRST_DELAY_S = 90

async def _logo_sweep_loop() -> None:
    """Resolve missing newsletter logos on a schedule, forever.

    This is the only recurring job in the service, and it lives here rather than
    in the crawler because nothing schedules the crawler — `python -m
    app.crawl.run` is invoked by hand, so a pass added there would never execute.

    `to_thread` is load-bearing: the resolvers are synchronous `httpx` and would
    otherwise block the event loop, stalling every search request for the length
    of a sweep.
    """
    interval = max(1, settings.logo_sweep_interval_hours) * 3600
    await asyncio.sleep(_LOGO_SWEEP_FIRST_DELAY_S)  # let boot settle first
    while True:
        try:
            result = await asyncio.to_thread(sweep_once, settings.database_url, _catalog.newsletters)
            logger.info("logo sweep complete %s", result.as_dict())
        except asyncio.CancelledError:
            raise
        except Exception:  # a failed sweep must never take the service down
            logger.warning("logo sweep loop error", exc_info=True)
        await asyncio.sleep(interval)


#: The current trend digest, or `None` until the first refresh lands. Module-level
#: for the same reason `_catalog` is: one copy per process, read by a route.
_trends: TrendDigest | None = None


async def _trend_refresh_loop() -> None:
    """Keep the trend digest current, forever.

    `to_thread` for the same reason as the logo sweep: the fetcher is synchronous
    `httpx` and would otherwise block the event loop for the length of a refresh,
    stalling every search request behind three third-party feed reads.
    """
    global _trends
    interval = max(1, settings.trend_refresh_interval_hours) * 3600
    await asyncio.sleep(_TREND_FIRST_DELAY_S)  # let boot settle first
    while True:
        try:
            digest = await asyncio.to_thread(refresh_once, _catalog.newsletters)
            # Keep the last good digest rather than replacing it with an empty one:
            # a transient outage should not blank the signal mid-afternoon. A
            # genuinely stale digest is caught by `is_fresh` at the read side.
            if digest.any_source_ok or _trends is None:
                _trends = digest
            logger.info(
                "trend refresh complete categories=%d terms=%d sources=%s",
                len(digest.categories),
                len(digest.terms),
                {s.name: s.headlines if s.ok else "failed" for s in digest.sources},
            )
        except asyncio.CancelledError:
            raise
        except Exception:  # a failed refresh must never take the service down
            logger.warning("trend refresh loop error", exc_info=True)
        await asyncio.sleep(interval)


@asynccontextmanager
async def _lifespan(_app: FastAPI):
    tasks: list[asyncio.Task] = []
    if settings.logo_sweep_enabled:
        tasks.append(asyncio.create_task(_logo_sweep_loop()))
        logger.info("logo sweep armed every %sh", settings.logo_sweep_interval_hours)
    if settings.trend_refresh_enabled:
        tasks.append(asyncio.create_task(_trend_refresh_loop()))
        logger.info("trend refresh armed every %sh", settings.trend_refresh_interval_hours)
    try:
        yield
    finally:
        for task in tasks:
            task.cancel()
            with suppress(asyncio.CancelledError):
                await task
        # The live-discovery client is a module-level httpx.Client kept warm
        # across requests, and nothing released it. Harmless in a single-process
        # container that exits anyway, but it left the service with no teardown
        # path at all — so anything that later needs one has somewhere to go.
        close_live_client()


app = FastAPI(title="Nevarro Search", version=__version__, lifespan=_lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[settings.web_origin],
    allow_credentials=True,
    allow_methods=["GET", "POST", "DELETE"],
    allow_headers=["*"],
)

# The catalog + index are built once at startup. PageRank authority is computed
# from the citation graph and baked into each newsletter before indexing. The
# crawler (Phase 6) will rebuild the index + authority when the catalog grows.
def _build_catalog():
    """Seed catalog + any newsletters the crawler has persisted, deduped by
    domain, then PageRank-scored."""
    catalog = load_seed_catalog()
    if settings.database_url:
        try:
            import psycopg

            from .crawl.store import PostgresDiscoveredStore

            with psycopg.connect(settings.database_url, autocommit=True) as conn:
                discovered = PostgresDiscoveredStore(conn).load_all()
            known = {n.domain for n in catalog.newsletters}
            catalog.newsletters.extend(n for n in discovered if n.domain not in known)
        except Exception:  # crawler growth is best-effort; never block startup
            # Best-effort is not the same promise as silent. Every
            # crawler-discovered newsletter disappearing from the catalog —
            # because Postgres was unreachable at startup, say — is
            # indistinguishable from "the crawler hasn't found any yet" unless
            # this says something. Every other broad except in this module logs.
            logger.exception(
                "loading crawler-discovered newsletters failed; serving seed catalog only"
            )
    # Hand every publisher logo we know to the API's /logo proxy, which resolves
    # marks by domain and has no other way to learn them.
    record_logos(settings.database_url, catalog.newsletters)
    return apply_pagerank(catalog)


# Set by `_build_lexicon` at import: which store answered, and how many of the
# entries came from the shipped seed. Both are reported on /health, because
# `lexicon_size` alone cannot distinguish "the store is broken" from "nothing has
# been learned yet" — and prod Postgres is not reachable from a laptop (no TCP
# proxy), so one curl is the only ground truth there is.
_lexicon_store_status = "unknown"
_lexicon_seeded = 0


def _build_lexicon() -> Lexicon:
    """World knowledge for query rewriting (see `lexicon.py`).

    A malformed seed file raises rather than degrading quietly — a bad entry
    would simply never match, and a search feature that silently does nothing is
    the hardest kind of regression to notice. It ships in the image, so a failure
    here is a build problem, not a runtime condition to tolerate.
    """
    global _lexicon_store_status, _lexicon_seeded
    lex = load_seed_lexicon()
    seeded = _lexicon_seeded = len(lex)

    # Overlay what production taught itself. Best-effort and off the request path:
    # this runs once at boot, and a store that cannot be reached must leave the
    # service serving the curated baseline rather than an empty lexicon or a 500.
    # Losing learned vocabulary degrades ranking; failing to boot loses search.
    try:
        store = get_lexicon_store()
        # Named from the type rather than re-deriving it from settings, matching
        # how `search_backend` is reported: what ran is the thing worth saying,
        # not what the config asked for.
        _lexicon_store_status = (
            "postgres" if type(store).__name__ == "PostgresLexiconStore" else "memory"
        )
        for entry in store.load_all():
            # Curated always wins a key collision. The trigger never asks about a
            # key the lexicon already resolves, so a collision means a human added
            # a seed entry for something the model had already guessed at — and the
            # hand-written answer is the one to keep.
            if lex.get(entry.key) is None:
                lex.add(entry)
    except Exception:
        # Loud, not silent: learned entries vanishing is indistinguishable from
        # "nothing has been learned yet" unless this says so.
        _lexicon_store_status = "unavailable"
        logger.exception("loading learned lexicon entries failed; serving the seed only")

    logger.info(
        "search: query lexicon ready (%d entries: %d seed + %d learned, store=%s)",
        len(lex),
        seeded,
        len(lex) - seeded,
        _lexicon_store_status,
    )
    return lex


def _build_index(catalog, lexicon: Lexicon | None = None):
    """The catalog search index. Prefer Typesense when a host is configured
    (typo-tolerant keyword + faceting that scales as the crawler grows the
    catalog); fall back to the in-memory BM25 index when Typesense isn't
    configured (dev/CI) or is unreachable at startup, so search always works.

    Semantic ranking is optional and gated (`SEMANTIC_ENABLED`; the model2vec
    model downloads on first use) — it's only wired into the in-memory path for
    now, so the fallback still blends semantic similarity when enabled.

    Query rewriting (`lexicon`) applies to BOTH paths: it happens above the
    index, so the two backends share one implementation of region facets, filler
    stripping and world-knowledge expansion.
    """
    if settings.typesense_host:
        try:
            from .typesense_index import TypesenseCatalogIndex, build_client

            index = TypesenseCatalogIndex(
                catalog,
                build_client(settings),
                settings.typesense_collection,
                embed_dimensions=settings.typesense_embed_dimensions,
                lexicon=lexicon,
            )
            count = index.reindex()
            if settings.semantic_enabled:
                logger.warning(
                    "SEMANTIC_ENABLED is set but semantic ranking isn't wired into the "
                    "Typesense path yet; using keyword + authority ranking."
                )
            logger.info("search: Typesense index ready (%d newsletters)", count)
            return index
        except Exception:
            logger.exception("Typesense unavailable at startup; using in-memory BM25 index")

    embedder = Model2VecEmbedder() if settings.semantic_enabled else None
    return NewsletterSearchIndex(catalog, embedder=embedder, lexicon=lexicon)


_catalog = _build_catalog()
_lexicon = _build_lexicon()
_index = _build_index(_catalog, _lexicon)
def _catalog_categories() -> list[str]:
    """Categories a hint could actually boost.

    `uncategorized` is excluded deliberately: it is the crawler's fallback for a
    row it could not classify, so hinting it would rank the unclassified pile
    rather than anything on topic. Used for BOTH the prompt's allow-list and the
    post-validation — one source, or the model gets told a category is valid and
    then has it silently dropped.
    """
    return sorted({n.category for n in _catalog.newsletters if n.category} - {"uncategorized"})


_interpreter = build_interpreter(settings, _catalog_categories())

# The entity layer: the catalog re-expressed as connected entities (creators +
# publications), plus any entities persisted from earlier sessions (live/crawl/AI
# discoveries). The live leg extends it per query so an unknown creator/publication
# still resolves. Indexed in Typesense (`entities`/`publications` collections) when
# configured, else the in-memory BM25 entity index.
_shared_entity_embedder = None


def _entity_embedder():
    """One shared model2vec embedder for the entity indexes (loads once), or None
    when semantic is off (dev/CI never download the model)."""
    global _shared_entity_embedder
    if not settings.semantic_enabled:
        return None
    if _shared_entity_embedder is None:
        _shared_entity_embedder = Model2VecEmbedder()
    return _shared_entity_embedder


def _build_entity_index(graph: EntityGraph):
    if settings.typesense_host:
        try:
            from .entity_index import TypesenseEntityIndex
            from .typesense_index import build_client

            index = TypesenseEntityIndex(
                graph,
                build_client(settings),
                entities=settings.typesense_entities_collection,
                publications=settings.typesense_publications_collection,
            )
            count = index.reindex()
            logger.info("entity search: Typesense index ready (%d docs)", count)
            return index
        except Exception:
            logger.exception("Typesense entity index unavailable at startup; using in-memory")
    return EntitySearchIndex(graph, embedder=_entity_embedder(), lexicon=_lexicon)


def _build_entity_layer(catalog):
    graph = build_entity_graph(catalog)
    if settings.database_url:
        try:
            graph.merge(get_entity_store().load_graph())
        except Exception:  # persisted entities are best-effort; never block startup
            logger.exception("loading persisted entities failed; catalog entities only")
    return graph, _build_entity_index(graph)


_entity_graph, _entity_index = _build_entity_layer(_catalog)


class PlanOut(BaseModel):
    label: str
    priceCents: int  # noqa: N815
    period: str
    url: str


class NewsletterResult(BaseModel):
    id: str
    name: str
    domain: str
    # Emitted as camelCase to match the web client's types (@nevarro/api-client).
    signupUrl: str  # noqa: N815
    provider: str
    category: str
    description: str
    # Where the newsletter is rooted, its estimated real-world readership, and
    # whether it's "hot" (widely read → the popular flag in the UI).
    region: str
    subscribers: int
    hot: bool
    score: float
    # Year the newsletter launched (its first issue), e.g. "2013". Empty when
    # unknown — the hover-card just omits the line.
    founded: str = ""
    # The writer(s) behind it, e.g. "Matt Levine" — shown as "by …" in results.
    # Empty when staff-written or unknown; the row just omits the line.
    author: str = ""
    subscribed: bool = False
    # Where this result came from, stated rather than inferred.
    #
    # The client used to guess: anything not explicitly "web" was assumed to be in
    # the curated catalog, and an ABSENT key read as catalog. Crawler-discovered
    # publications arrive with neither marker, so `POST /subscribe` was called
    # with only an id, `by_id` missed, and the subscribe 404'd — while the inbox
    # subscription succeeded, leaving Discover showing real subscriptions as not
    # subscribed. Emitting it removes the inference.
    source: str = "catalog"
    # Paid newsletters open a payment portal on subscribe; `plans` are the price
    # options shown there (empty for free newsletters).
    paid: bool = False
    plans: list[PlanOut] = []


class DiscoverResponse(BaseModel):
    query: str
    count: int
    results: list[NewsletterResult]
    # How the live web leg fared. Optional with an "ok" default so existing
    # clients (and the authed app, which has a populated catalog behind it)
    # are unaffected by the new field. An empty `results` with a non-"ok"
    # status means "we could not look", NOT "there is nothing" — see
    # `live_discovery.LiveStatus`.
    liveStatus: LiveStatus = "ok"  # noqa: N815


class Region(BaseModel):
    region: str
    count: int


def _strip_tag(address: str) -> str:
    """Reduce `u-abc123+stratechery@in.nevarroapp.com` to the owning address.

    Mirrors `normalizeInboundAddress` in the Node API. Kept deliberately simple:
    it only has to answer "is this an alias of that address", not parse a header.
    """
    local, sep, domain = address.strip().rpartition("@")
    if not sep or not local:
        return address.strip().lower()
    return f"{local.split('+', 1)[0]}@{domain}".lower()


def _resolve_subscribe_email(user_id: str, requested: str | None) -> str | None:
    """The address to hand a publisher, and the gate on who may choose it.

    `requested` arrives in the request body, and the browser can post to this
    endpoint too — so an unchecked value would let anyone sign an arbitrary
    address up to a newsletter. It is honoured only when it is an alias of the
    caller's own account address; anything else silently falls back to that
    address rather than failing the subscribe.
    """
    owned = get_user_inbound_address(user_id)
    if not owned:
        return None
    if requested and _strip_tag(requested) == _strip_tag(owned):
        return requested.strip()
    return owned


class SubscriptionChange(BaseModel):
    newsletter_id: str
    # Web-result metadata. When the id isn't in the curated catalog, the client
    # passes the live-search newsletter so we can remember it as a real
    # subscription (shown subscribed, listed in /subscriptions).
    name: str | None = None
    domain: str | None = None
    url: str | None = None
    # Paid-plan the user picked in the payment portal (the cost tracker). Nevarro
    # doesn't charge — it just records what they're paying on the provider.
    price_cents: int | None = None
    period: str | None = None
    # Record the follow without attempting a publisher signup.
    #
    # The two are separate concerns that happen to share this endpoint. The Node
    # API skips the signup when the public feed is already delivering (no reason
    # to hand an address to a publisher we can already read) — but the follow
    # still has to be recorded, or Discover shows a real subscription as not
    # subscribed. Defaults True so the browser and older callers are unchanged.
    attempt_signup: bool = True
    # Per-subscription ingest alias to sign up with, supplied by the Node API so
    # inbound mail is attributable to one subscription. Never trusted as given:
    # the browser calls this endpoint too, and signing an arbitrary address up to
    # a publisher would be a spam vector. It is only honoured when it resolves to
    # the caller's own account address — see `_resolve_subscribe_email`.
    subscribe_email: str | None = None


class SubscriptionState(BaseModel):
    newsletter_id: str
    subscribed: bool
    # One of `SignupOutcome`: "subscribed" when a provider confirmed the signup,
    # "no_handler" when this provider has no public path, "attempt_failed" when a
    # handler ran and the provider refused, "signup_pending" when nothing was
    # attempted or the provider is waiting on the user.
    #
    # The default is PENDING and stays PENDING: it is the value for the branches
    # that never call `attempt_signup` at all, and "nothing was attempted" is
    # what PENDING means. Defaulting to NO_HANDLER here would report a structural
    # absence we never actually checked for.
    signupStatus: str = SignupOutcome.PENDING.value  # noqa: N815
    signupUrl: str | None = None  # noqa: N815


def _index_self_check() -> dict[str, object]:
    """Does the index still answer a query whose answer is known?

    `/health` reported a hardcoded `"status": "ok"` and therefore could not go
    red for any fault in the thing it was named after. Every number beside it —
    `catalog_size`, `lexicon_size`, `search_backend` — describes the index
    without ever querying it, so an index that returned nothing at all read
    exactly like a healthy one. A liveness probe that cannot fail is how a search
    fault survives a deploy.

    The probe is a CORRECTNESS assertion, not a count: search for a document the
    catalog is known to contain and require that document back. The query is
    derived from the catalog rather than hardcoded, so it cannot rot when the
    seed changes — whatever the first entry is, it is a real member, and if
    searching its own name does not find it the index is unusable regardless of
    how many documents it claims.

    Cheap enough to run per call: three BM25 legs over the live catalog measure
    ~0.6ms, which is why this is live rather than a snapshot taken at boot. A
    snapshot would stay green through a later index rebuild that broke.
    """
    probe = _catalog.newsletters[0] if _catalog.newsletters else None
    if probe is None:
        return {"ok": False, "reason": "catalog is empty"}
    try:
        hits = _index.search(probe.name, limit=3)
    except Exception as exc:  # a raising index is unusable, not unhealthy-ish
        return {"ok": False, "reason": f"search raised {type(exc).__name__}", "query": probe.name}
    domains = [h.newsletter.domain for h in hits]
    if probe.domain in domains:
        return {"ok": True, "query": probe.name, "rank": domains.index(probe.domain) + 1}
    return {
        "ok": False,
        "reason": "a known-good query did not return its own document",
        "query": probe.name,
        "expected": probe.domain,
        "returned": len(domains),
    }


@app.get("/health")
def health(response: Response) -> dict[str, object]:
    # "typesense" when the Typesense index is live, else "bm25" (in-memory
    # fallback) — so ops can confirm which backend is actually serving search.
    backend = "typesense" if type(_index).__name__ == "TypesenseCatalogIndex" else "bm25"
    # 503 on a failed correctness probe, so a platform healthcheck actually
    # holds the deploy back. Returning 200 with a "degraded" string in the body
    # is the same failure one layer up: nothing polling this reads the body.
    self_check = _index_self_check()
    if not self_check["ok"]:
        response.status_code = 503
    return {
        "status": "ok" if self_check["ok"] else "degraded",
        # The assertion behind `status`. Present on success too, with the rank,
        # so a reader can see WHICH query was proven rather than trusting a word.
        "index_self_check": self_check,
        "version": __version__,
        "catalog_size": len(_catalog),
        "search_backend": backend,
        # Query-rewrite vocabulary size, so a deploy is verifiable with one curl
        # rather than by eyeballing search results.
        "lexicon_size": len(_lexicon),
        # The two numbers that make `lexicon_size` mean something. Alone it is
        # ambiguous after a restart: 24 could be "learned nothing yet" or "the
        # store failed and we degraded to the seed", and those want opposite
        # responses. "postgres" | "memory" (no DATABASE_URL — dev/CI, which is no
        # persistence rather than broken persistence) | "unavailable" (a store was
        # configured and could not be read).
        "lexicon_store": _lexicon_store_status,
        # Learned entries surviving in the store, counted rather than inferred by
        # subtracting a seed size the reader has to know. This is the number the
        # redeploy test actually asks about.
        "lexicon_learned": len(_lexicon) - _lexicon_seeded,
        # Whether query interpretation is actually armed on THIS service. The key
        # and the switch are per-service on Railway, so "the key is set" on the
        # api service says nothing about search — this is the one-curl check that
        # the credential reached the process that needs it.
        "query_ai": not isinstance(_interpreter, NullInterpreter),
        # The learning funnel. Each stage narrows the one above, so a stalled
        # stage names the fault without needing a live investigation. See
        # InterpretCounters. Process-local; reset by every restart.
        **COUNTERS.snapshot(),
        # Rolling p50/p95 per stage, in milliseconds, for the last WINDOW
        # requests. The point is the breakdown, not the total: `discover.live`
        # far above `discover.catalog` means the upstream walk, and a cold vs.
        # warm cache is visible as a bimodal p50/p95 gap on that one stage.
        # Absent keys mean nothing has called that path since boot.
        "latency_ms": LATENCY.snapshot(),
    }


@app.get("/trending")
def trending() -> dict[str, object]:
    """What the world is talking about, scored against our own categories.

    Read by the recommender's `trend` component. Public and read-only: it exposes
    public headlines and our own category names, nothing about any reader.

    `status` is the load-bearing field, and the reason this isn't just a map:

      - `ok`        — a fresh digest from at least one working feed.
      - `stale`     — we have a digest, but it is older than `DIGEST_TTL`.
      - `unavailable` — the refresh has never succeeded, or is not armed.

    An empty `categories` map means "no signal" either way, and the caller must
    contribute **zero** rather than guessing. Reporting `ok` with an empty map
    would make a dead feed indistinguishable from a flat news day — the exact
    ambiguity that let the logo sweep fail quietly in production for eight days.
    """
    digest = _trends
    if digest is None or not digest.any_source_ok:
        return {
            "status": "unavailable",
            "reason": "not armed" if not settings.trend_refresh_enabled else "no successful refresh",
            "categories": {},
        }
    fresh = digest.is_fresh(datetime.now(timezone.utc))
    return {"status": "ok" if fresh else "stale", **digest.as_dict()}


@app.get("/regions", response_model=list[Region])
def regions() -> list[Region]:
    """Distinct regions (busiest first) for the discovery filter chips."""
    return [Region(region=r, count=c) for r, c in _catalog.regions()]


class WebNewsletterResult(BaseModel):
    id: str
    name: str
    domain: str
    description: str
    url: str


class WebSearchResponse(BaseModel):
    query: str
    count: int
    # False when Typesense isn't configured — lets the UI hide the section.
    configured: bool
    # "ok" normally; "unavailable" when the provider couldn't be reached (so the
    # UI can distinguish a real outage from a genuine no-match).
    status: str = "ok"
    results: list[WebNewsletterResult]


@app.get("/search/web", response_model=WebSearchResponse)
def search_web(
    q: str = Query(..., min_length=1, max_length=200),
    limit: int = Query(50, ge=1, le=100),
    # "all" = open discovery (default, replaces the old web search); "mine" =
    # restrict to the user's own subscribed newsletters.
    scope: str = Query("all", pattern="^(all|mine)$"),
    session: Session = Depends(require_session),
    provider: WebSearchProvider = Depends(get_web_search_provider),
) -> WebSearchResponse:
    """Newsletter web search: internal Typesense results (ingested editions,
    grouped by sender), deduped against the curated catalog so the web section
    only shows newsletters /discover didn't already list. Open-web breadth comes
    from the crawler-grown catalog (/discover), not a live web search. `scope=mine`
    restricts to the caller's subscribed senders."""
    configured = not isinstance(provider, NullWebSearchProvider)
    known = {n.domain for n in _catalog.newsletters}
    status = "ok"
    hits = []
    if configured:
        # For a user-scoped search, restrict to the senders the user subscribes
        # to; the id list also authorizes the query to that user's newsletters.
        sender_ids = (
            get_user_subscribed_sender_ids(session.user_id) if scope == "mine" else None
        )
        try:
            hits = provider.search(q, limit=limit, sender_ids=sender_ids)
        except WebSearchError:
            # Typesense couldn't be reached. Report it instead of a silent empty
            # list; the curated catalog still answers the search.
            status = "unavailable"
    results = [
        WebNewsletterResult(
            id=h.id, name=h.name, domain=h.domain, description=h.description, url=h.url
        )
        for h in hits
        if h.domain not in known
    ]
    return WebSearchResponse(
        query=q, count=len(results), configured=configured, status=status, results=results[:limit]
    )


class AutocompleteResponse(BaseModel):
    query: str
    suggestions: list[str]


@app.get("/search/autocomplete", response_model=AutocompleteResponse)
def search_autocomplete(
    q: str = Query(..., min_length=1, max_length=100),
    limit: int = Query(6, ge=1, le=20),
    session: Session = Depends(require_session),
    provider: WebSearchProvider = Depends(get_web_search_provider),
) -> AutocompleteResponse:
    """Type-ahead newsletter suggestions from Typesense (prefix + typo tolerant).
    Best-effort: an unconfigured or unreachable provider yields no suggestions
    rather than an error, so the search box never looks broken."""
    suggestions: list[str] = []
    if not isinstance(provider, NullWebSearchProvider):
        try:
            suggestions = provider.suggest(q, limit=limit)
        except WebSearchError:
            suggestions = []
    return AutocompleteResponse(query=q, suggestions=suggestions)


def _blend_live_web(
    hits, query: str, limit: int, *, live_limit: int | None = None
) -> tuple[list, LiveStatus]:
    """Blend a live newsletter-web search into local hits when enabled.

    Returns `(hits, live_status)`. Best-effort as before: a live failure leaves
    the local hits untouched — the status is reported alongside rather than
    replacing them, because local coverage is what makes a failed live leg
    survivable for the chip queries (all ten have local hits; typed niche
    queries mostly have none).

    `ok` when the leg is switched off, since nothing was attempted and nothing
    is missing.

    `live_limit` is how many rows to *ask the upstream for*, which is not the
    same question as how many rows to return; it defaults to `limit` so the
    landing demo (already capped at twelve) is unaffected. `blend()` is always
    given the caller's `limit`, so asking for fewer live rows shortens the live
    tail and can never truncate a catalog hit — local hits lead the blend.
    """
    if not settings.live_search_enabled:
        return hits, "ok"
    ask = limit if live_limit is None else live_limit
    try:
        live, status = live_search(query, limit=ask, max_pages=settings.live_search_max_pages)
    except Exception:  # never let the live leg break discovery
        logger.warning("live search leg failed; serving local results only", exc_info=True)
        return hits, "unavailable"
    # Substack hands us a publisher logo per publication — including for domains
    # already in the local catalog, whose copy the blend is about to drop. Record
    # before blending so those logos aren't lost with the duplicate.
    record_logos(settings.database_url, live)
    return blend_live(hits, live, limit), status


def _newsletter_result(hit, subscribed: set[str]) -> NewsletterResult:
    """One search hit → the wire shape shared by /discover and /discover/public."""
    n = hit.newsletter
    return NewsletterResult(
        id=n.id,
        name=n.name,
        domain=n.domain,
        signupUrl=n.signup_url,
        provider=n.provider,
        category=n.category,
        description=n.description,
        region=n.region,
        subscribers=n.subscribers,
        hot=n.hot,
        score=round(hit.score, 4),
        founded=n.founded,
        author=n.author,
        subscribed=n.id in subscribed,
        # Membership, not provenance-by-omission: a hit is "catalog" only when the
        # curated catalog can actually resolve its id, which is exactly the test
        # `POST /subscribe` applies.
        source="catalog" if _catalog.by_id(n.id) is not None else "web",
        paid=n.paid,
        plans=[
            PlanOut(
                label=p.label,
                priceCents=p.price_cents,
                period=p.period,
                url=p.url or n.signup_url,
            )
            for p in n.plans
        ],
    )


# A query is "weak" when it returned almost nothing, or nothing that scored like a
# real match. DISCOVERY_THRESHOLD is reused rather than re-derived so "weak enough
# to send the crawler after" and "weak enough to ask what it means" stay one number.
# The score floor sits below what a single genuine keyword match scores (~0.46 on
# the live catalog) and above a semantic-only or live-blend hit (~0.27).
_WEAK_SCORE_FLOOR = 0.35
# Shortest query worth interpreting — one or two characters is always mid-typing.
_INTERPRET_MIN_CHARS = 3


def _schedule_interpretation(background: BackgroundTasks, query: str, hits) -> None:
    """Learn what an unknown query meant, after the response has gone out.

    Deliberately NOT on `/discover/public`: that endpoint is anonymous, so putting
    a model call behind it would make an unauthenticated request able to spend
    money.

    The `matched_keys` check is what makes this affordable. A query is asked about
    at most once ever, because both outcomes — an answer or a `negative_entry` —
    populate `matched_keys` permanently. Everything else here is a guard on top of
    that: length, weakness, and a global rate ceiling inside the interpreter.
    """
    COUNTERS.bump("queries_evaluated")
    if isinstance(_interpreter, NullInterpreter):
        return
    if len(query.strip()) < _INTERPRET_MIN_CHARS:
        return
    if rewrite_query(query, _lexicon).matched_keys:
        return  # already understood, or already asked and answered
    top = max((h.score for h in hits), default=0.0)
    if len(hits) > DISCOVERY_THRESHOLD and top >= _WEAK_SCORE_FLOOR:
        return  # the deterministic path answered this well
    COUNTERS.bump("judged_weak")
    background.add_task(_interpret_and_learn, query)


def _interpret_and_learn(query: str) -> None:
    """Background task: ask, validate, write back. Never raises — a failure here
    must not surface anywhere, and the response has already been sent.

    Deliberately a plain `def`, not `async def`. The interpreter makes a blocking
    HTTP call; Starlette runs a sync background task through `run_in_threadpool`
    and awaits an async one directly, so making this a coroutine would stall the
    event loop for the length of a model call and freeze every concurrent search.
    Same hazard the logo sweep documents, arrived at from the other direction.
    """
    try:
        raw = _interpreter.interpret(query)
        clean = sanitize(raw, query, _catalog_categories()) if raw is not None else None
        if clean is not None:
            COUNTERS.bump("answers_accepted")
        # A declined or unusable answer is still worth recording: a negative entry
        # is what stops this query being paid for again on every future search.
        entry = to_entry(query, clean) if clean is not None else negative_entry(query)
        # In-memory first: the index holds a reference to this Lexicon, so the
        # entry is live on the very next search with no rebuild. Persisting second
        # means a database hiccup costs durability, never the improvement the
        # searcher is about to get.
        _lexicon.add(entry)
        # Counts negative entries too: "we asked and there was nothing useful" is
        # a real thing learned, and the accepted-vs-written gap is what shows how
        # much of the spend is producing usable vocabulary. It counts the
        # in-memory write, which is what makes the next search better; the
        # persist below is what makes the one after a restart better, and it is
        # allowed to fail without changing the funnel.
        COUNTERS.bump("entries_written")
        try:
            get_lexicon_store().upsert(entry)
        except Exception:
            logger.warning(
                "persisting learned entry %r failed; it is live but will not "
                "survive a restart",
                entry.key,
                exc_info=True,
            )
        logger.info(
            "learned query %r -> terms=%s categories=%s",
            entry.key,
            entry.terms,
            entry.categories,
        )
    except Exception:
        logger.warning("learning query %r failed", query, exc_info=True)


# How many rows the live leg is asked for on the authed `/discover`, as opposed
# to how many results the endpoint returns.
#
# **These had to be separated because `limit` was doing two incompatible jobs.**
# The client asks for `limit=200` (a page size), and that number was handed
# straight to `live_search`, where it is a *stopping condition*: the walk keeps
# paging Substack (~20 per page) until it has that many. It never gets 200, so
# it always ran out the 3s wall-clock budget instead, came back `degraded`, and
# — the part that actually hurt — could never be reused, because the cache-reuse
# test is `complete or len(data) >= limit` (`live_discovery.live_search`). A
# budget-truncated walk is not `complete`, and ~40 rows is not >= 200, so neither
# branch was reachable: **every keystroke re-walked the feed from page one and
# the 600s cache was dead code on this route.** Measured against the deployed
# service, the same query cold vs. warm is 1.8-2.0s vs. 0.24s.
#
# Twenty-four fits inside the first page or two, so the walk stops naturally
# (`ok`, cached for the full TTL) and `len(data) >= 24` is reachable on the way
# back in. Same reasoning as `PUBLIC_DISCOVER_MAX_RESULTS` below, which fixed
# this for the landing demo and was never applied here.
DISCOVER_LIVE_BLEND_LIMIT = 24


@app.get("/discover", response_model=DiscoverResponse)
def discover(
    background: BackgroundTasks,
    q: str = Query(..., min_length=1, max_length=200),
    limit: int = Query(200, ge=1, le=1000),
    region: str | None = Query(None, max_length=60),
    session: Session = Depends(require_session),
    store: SubscriptionStore = Depends(get_subscription_store),
) -> DiscoverResponse:
    with measure("discover.total") as total:
        with measure("discover.catalog") as catalog_ms:
            hits = _index.search(q, limit=limit, region=region)
        # Weakness is judged on the CATALOG hits, before the live leg blends in.
        # `blend()` scores live results positionally (`base * 0.9 - i * 0.001`), which
        # says nothing about how well they matched — so a query the catalog cannot
        # answer at all still comes back as a full page scoring ~0.45. Measured after
        # the blend, the trigger reads that as "answered well" and the service never
        # learns anything: verified in production, where `birkenstocks` returned ten
        # live hits at 0.450..0.441 and the lexicon stayed at 24.
        catalog_hits = list(hits)
        # Live web leg only when not browsing a region facet (live has no region tag).
        live_status: LiveStatus = "ok"
        live_ms = 0.0
        if region is None:
            with measure("discover.live") as live:
                hits, live_status = _blend_live_web(
                    hits, q, limit, live_limit=DISCOVER_LIVE_BLEND_LIMIT
                )
            live_ms = live.ms
        with measure("discover.subscribed") as subs_ms:
            subscribed = store.subscribed_ids(session.user_id)
        with measure("discover.serialize") as serialize_ms:
            results = [_newsletter_result(h, subscribed) for h in hits]
        _schedule_interpretation(background, q, catalog_hits)

    # One line per search, with the stage breakdown. `liveStatus` rides along
    # because a fast request and a request whose live leg never answered look
    # identical in a total — and only one of them is good news.
    logger.info(
        "discover q=%r results=%d live=%s ms total=%.0f catalog=%.0f live=%.0f "
        "subscribed=%.0f serialize=%.0f",
        q,
        len(results),
        live_status,
        total.ms,
        catalog_ms.ms,
        live_ms,
        subs_ms.ms,
        serialize_ms.ms,
    )
    return DiscoverResponse(
        query=q, count=len(results), results=results, liveStatus=live_status
    )


# Anonymous taste of the engine for the landing-page demo. No region facets, and
# per-IP rate limited so scraping the whole catalog through it is more work than
# just signing up.
#
# **This number is a latency control, not a generosity dial.** It was 100. The
# live leg pages Substack ~20 at a time and keeps going until it has `limit`, so
# 100 meant 7-8 sequential upstream round trips — measured at 7.2-10.1s cold,
# for a marketing page that shows three or four rows above the fold and renders
# every row it is given. Twelve fits in one page, which is the whole difference.
PUBLIC_DISCOVER_MAX_RESULTS = 12
_public_limiter = FixedWindowLimiter(limit=30, window_seconds=60.0)


def _client_ip(request: Request) -> str:
    """The address the trusted edge observed, for rate-limit keying.

    X-Forwarded-For reads `<client>, <proxy1>, <proxy2>` and each hop *appends*,
    so with exactly one trusted proxy in front (Railway) the entry we put there
    is the LAST one. The first entry is whatever the caller chose to send: taking
    it — as this did — let anyone mint a fresh rate-limit bucket per request just
    by varying a header, which made the /discover/public limiter decorative.
    """
    forwarded = request.headers.get("x-forwarded-for", "")
    if forwarded:
        hops = [hop.strip() for hop in forwarded.split(",") if hop.strip()]
        if hops:
            return hops[-1]
    return request.client.host if request.client else "unknown"



def _record_public_search(query: str, result_count: int, live_status: LiveStatus) -> None:
    """Feed the discovery queue from the landing demo — but only from a search we
    can actually vouch for.

    **A zero is only evidence of a gap when the live leg completed.** `unavailable`
    means the leg timed out or errored, and `degraded` means it stopped partway;
    in both cases the result count says more about Substack's latency than about
    our catalog. Recording those as coverage gaps would send the crawler after
    topics that are not missing — poisoning the queue with the failures we spent
    #388 learning to distinguish. So: record on `ok` only.

    Promotion to an actual discovery target is gated separately, in the store, on
    repetition — this endpoint is unauthenticated, so a first sighting must never
    become crawler work. See `analytics.MIN_SEARCHES_TO_PROMOTE`.

    Best-effort: analytics never affect the response.
    """
    if live_status != "ok":
        return
    if _looks_like_an_email(query):
        return
    try:
        get_analytics_store().record_search(query, result_count)
    except Exception:
        logger.warning("recording public search analytics failed", exc_info=True)


# A visitor who types their own address into a search box should not have it
# stored. Cheap and deliberately over-broad: anything with an "@" between two
# non-space runs is dropped rather than recorded.
_EMAILISH = re.compile(r"\S+@\S+")


def _looks_like_an_email(query: str) -> bool:
    return bool(_EMAILISH.search(query))


@app.get("/discover/public", response_model=DiscoverResponse)
def discover_public(
    request: Request,
    q: str = Query(..., min_length=1, max_length=200),
    limit: int = Query(PUBLIC_DISCOVER_MAX_RESULTS, ge=1, le=100),
) -> DiscoverResponse:
    if not _public_limiter.allow(_client_ip(request)):
        raise HTTPException(
            status_code=429, detail="Too many searches — try again in a minute"
        )
    capped = min(limit, PUBLIC_DISCOVER_MAX_RESULTS)
    hits, live_status = _blend_live_web(_index.search(q, limit=capped), q, capped)
    results = [_newsletter_result(h, subscribed=set()) for h in hits]
    _record_public_search(q, len(results), live_status)
    return DiscoverResponse(
        query=q, count=len(results), results=results, liveStatus=live_status
    )


# --- entity search (the intent-aware discovery layer) -----------------------


class EntitySocial(BaseModel):
    platform: str
    url: str


class RelatedEntity(BaseModel):
    id: str
    type: str
    name: str


class PublicationBrief(BaseModel):
    id: str
    name: str
    domain: str
    signupUrl: str  # noqa: N815
    platform: str = ""
    subscribers: int = 0


class ContentBrief(BaseModel):
    id: str
    title: str
    summary: str = ""
    url: str = ""
    publishedAt: str = ""  # noqa: N815


class EntitySearchResult(BaseModel):
    id: str
    type: str  # "creator" | "publication"
    name: str
    description: str = ""
    score: float
    topics: list[str] = []
    # Creator fields
    image: str = ""  # avatar / photo URL when known
    website: str = ""
    social: list[EntitySocial] = []
    publications: list[PublicationBrief] = []  # what this creator produces
    related: list[RelatedEntity] = []  # similar creators
    # Publication fields
    domain: str = ""
    signupUrl: str = ""  # noqa: N815
    platform: str = ""
    category: str = ""
    subscribers: int = 0
    creator: RelatedEntity | None = None  # who's behind this publication
    # What this entity has published recently (the content-retrieval step).
    content: list[ContentBrief] = []


class EntitySearchResponse(BaseModel):
    query: str
    intent: str
    count: int
    results: list[EntitySearchResult]


def _publication_brief(pub) -> PublicationBrief:
    return PublicationBrief(
        id=pub.id, name=pub.title, domain=pub.domain, signupUrl=pub.signup_url,
        platform=pub.platform, subscribers=pub.subscribers,
    )


def _content_brief(item) -> ContentBrief:
    return ContentBrief(id=item.id, title=item.title, summary=item.summary,
                        url=item.url, publishedAt=item.published_at)


def _creator_result(creator, graph: EntityGraph, index, score: float) -> EntitySearchResult:
    """One creator → the wire shape, expanded with their publications, related
    creators and recent content. Shared by `/search` and `/creators/popular` so a
    creator card is built one way regardless of how it was found."""
    related = index.related(creator.id, limit=6) or graph.related_creators(creator.id, limit=6)
    return EntitySearchResult(
        id=creator.id, type="creator", name=creator.name, description=creator.description,
        score=score, topics=list(creator.topics), image=creator.image, website=creator.website,
        social=[EntitySocial(platform=p, url=u) for p, u in creator.social],
        publications=[_publication_brief(p) for p in graph.publications_for_creator(creator.id)],
        related=[RelatedEntity(id=c.id, type="creator", name=c.name) for c in related],
        content=[_content_brief(c) for c in graph.content_for_creator(creator.id, limit=6)],
    )


def _entity_result(hit, graph: EntityGraph, index) -> EntitySearchResult:
    """One entity hit → the wire shape, expanded with its connections (a creator's
    publications + related creators + recent content; a publication's creator +
    recent content). Related creators come from embedding similarity when available,
    else shared-topic overlap."""
    e = hit.entity
    if hit.entity_type == EntityType.CREATOR:
        return _creator_result(e, graph, index, round(hit.score, 4))
    creator = graph.creator_for_publication(e.id)
    return EntitySearchResult(
        id=e.id, type="publication", name=e.title, description=e.description,
        score=round(hit.score, 4), topics=list(e.topics), domain=e.domain,
        signupUrl=e.signup_url, platform=e.platform, category=e.category,
        subscribers=e.subscribers,
        creator=RelatedEntity(id=creator.id, type="creator", name=creator.name) if creator else None,
        content=[_content_brief(c) for c in graph.content_for_publication(e.id, limit=6)],
    )


# How many publications the entity live walk is asked for, regardless of the
# response page size. One or two upstream pages — enough to resolve the creator
# the searcher typed, which is what this leg is for.
ENTITY_LIVE_WALK_LIMIT = 30

# The merged graph + index built for one query. `live_entity_graph` already
# caches the upstream payload, but the expensive part is downstream of it and was
# not cached at all: merging the catalog graph (a deep copy) and constructing an
# `EntitySearchIndex`, which tokenizes the whole corpus, builds a BM25 model over
# it, and — with SEMANTIC_ENABLED on, as it is in prod — embeds every entity. On
# a ~1000-entity graph that ran on every single request, including the repeats a
# debounced search box generates for one settled query.
#
# Same TTL and cap as the graph cache it shadows. Keyed on the query alone: the
# only other input is the catalog graph, which is built once at boot, and the
# lexicon, which every index holds by reference so a cached one still sees
# entries the interpreter learns.
_ENTITY_INDEX_TTL_S = 600.0
_ENTITY_INDEX_MAX = 256
_entity_index_cache: dict[str, tuple[float, EntityGraph, EntitySearchIndex]] = {}


def _entity_graph_for_query(query: str, limit: int) -> tuple[EntityGraph, EntitySearchIndex]:
    """The catalog entity graph, extended with live-discovered entities when live
    search is on — so a creator/publication the catalog never knew still resolves.
    Falls back to the static catalog graph/index (fast) when live adds nothing."""
    if not settings.live_search_enabled:
        return _entity_graph, _entity_index
    key = query.strip().lower()
    cached = _entity_index_cache.get(key)
    if cached and cached[0] > time.monotonic():
        return cached[1], cached[2]
    try:
        # Capped for the same reason `/discover`'s live ask is: `limit` here is a
        # response page size (the route accepts up to 200) and it was being used
        # as the upstream walk's stopping condition. The budget bounds the damage
        # now, but a large ask still means spending the whole budget every time
        # rather than stopping at the first page or two.
        live_graph = live_entity_graph(
            query,
            limit=min(limit, ENTITY_LIVE_WALK_LIMIT),
            max_pages=settings.live_search_max_pages,
        )
    except Exception:
        logger.warning("live entity leg failed; catalog entities only", exc_info=True)
        live_graph = EntityGraph()
    if not (live_graph.creators or live_graph.publications):
        return _entity_graph, _entity_index
    # Accumulate: persist what we just discovered (with real bios/social) so it
    # survives into future sessions — the seed of self-improving discovery.
    if settings.database_url:
        try:
            get_entity_store().save_graph(live_graph)
        except Exception:
            logger.warning("persisting live-discovered entities failed", exc_info=True)
    graph = EntityGraph()
    graph.merge(_entity_graph)
    graph.merge(live_graph)
    index = EntitySearchIndex(graph, embedder=_entity_embedder(), lexicon=_lexicon)
    evict_to_cap(_entity_index_cache, _ENTITY_INDEX_MAX)
    _entity_index_cache[key] = (time.monotonic() + _ENTITY_INDEX_TTL_S, graph, index)
    return graph, index


def clear_entity_index_cache() -> None:
    """Tests only — the running service lets entries expire."""
    _entity_index_cache.clear()


@app.get("/search", response_model=EntitySearchResponse)
def entity_search(
    q: str = Query(..., min_length=1, max_length=200),
    limit: int = Query(30, ge=1, le=200),
    session: Session = Depends(require_session),
) -> EntitySearchResponse:
    """Entity-first discovery: classify intent, resolve the query to creators /
    publications, and return each hit with its connections. The same path works for
    a person, a publication, or a topic."""
    with measure("search.total") as total:
        intent = classify_intent(q, _lexicon)
        # `graph` covers the live upstream walk AND the index build (BM25 over the
        # merged corpus, plus an embedding pass when semantic is armed). They are
        # timed together because they are one decision — whether this query gets a
        # per-request index at all — and separating them would suggest the build
        # can be kept while the walk is dropped.
        with measure("search.graph") as graph_ms:
            graph, index = _entity_graph_for_query(q, limit)
        with measure("search.rank") as rank_ms:
            hits = index.search(q, intent=intent, limit=limit)
        # Expansion is its own stage because it is quadratic in a way the others
        # are not: `related()` is a full-corpus scan run once per hit.
        with measure("search.expand") as expand_ms:
            results = [_entity_result(h, graph, index) for h in hits]
        # Learn what the catalog is missing: a (near-)empty query is queued for the
        # crawler to go discover. Best-effort — analytics never affect the response.
        try:
            get_analytics_store().record_search(q, len(results))
        except Exception:
            logger.warning("recording search analytics failed", exc_info=True)

    logger.info(
        "search q=%r intent=%s results=%d ms total=%.0f graph=%.0f rank=%.0f expand=%.0f",
        q,
        intent.value,
        len(results),
        total.ms,
        graph_ms.ms,
        rank_ms.ms,
        expand_ms.ms,
    )
    return EntitySearchResponse(query=q, intent=intent.value, count=len(results), results=results)


@app.get("/creators/popular", response_model=EntitySearchResponse)
def popular_creators(
    limit: int = Query(24, ge=1, le=100),
    session: Session = Depends(require_session),
) -> EntitySearchResponse:
    """Top creators with **no query** — what the Discover space leads with.

    `/search` cannot serve this: it requires `q`, and the first thing a reader sees
    on Discover is a blank slate. Ranked by the combined readership of everything a
    creator writes, so the row opens on names a reader plausibly recognises.

    `score` carries that reach rather than a relevance score; there is no query to
    be relevant to. Creators with no linked publication are omitted — a name with
    nothing to subscribe to is a dead card.
    """
    ranked = _entity_graph.popular_creators(limit=limit)
    results = [
        _creator_result(creator, _entity_graph, _entity_index, float(reach))
        for creator, reach in ranked
    ]
    return EntitySearchResponse(query="", intent="popular", count=len(results), results=results)


@app.get("/creators/{creator_id}", response_model=EntitySearchResult)
def creator_detail(
    creator_id: str,
    session: Session = Depends(require_session),
) -> EntitySearchResult:
    """One creator, by id — everything the graph knows about them.

    The card in Discover shows a name, a face and a count; the bio, the socials,
    the publications and the recent posts were all being fetched and thrown away
    because there was nowhere to put them. This is that somewhere.

    No new shape and no second assembly: it returns `_creator_result`, the same
    builder `/search` and `/creators/popular` use, so a creator is built one way
    however it was reached. What this adds is the ability to ask for one *by id*,
    which a shareable URL needs and neither of those can do.

    Registered **after** `/creators/popular` on purpose. Declared the other way
    round, "popular" binds to `creator_id`, the row that opens Discover 404s as
    an unknown creator, and the only symptom is an empty top row —
    `test_popular_is_not_swallowed_by_the_id_route` holds the ordering.
    """
    creator = _entity_graph.creators.get(creator_id)
    if creator is None:
        raise HTTPException(status_code=404, detail="Unknown creator")
    # `reach` rather than a relevance score, matching `/creators/popular`: there
    # is no query here either.
    reach = sum(p.subscribers for p in _entity_graph.publications_for_creator(creator_id))
    return _creator_result(creator, _entity_graph, _entity_index, float(reach))


# --- topics (first-class subject nodes + their hubs) ------------------------


class TopicSummary(BaseModel):
    slug: str
    name: str
    count: int  # how many creators + publications cover it


class TopicHub(BaseModel):
    slug: str
    name: str
    creators: list[RelatedEntity]
    publications: list[PublicationBrief]


@app.get("/topics", response_model=list[TopicSummary])
def topics(
    limit: int = Query(60, ge=1, le=500),
    session: Session = Depends(require_session),
) -> list[TopicSummary]:
    """Every topic the catalog covers, busiest first — the browsable subject index."""
    return [
        TopicSummary(slug=t.id, name=t.name, count=n)
        for t, n in _entity_graph.topic_counts()[:limit]
    ]


@app.get("/topics/{slug}", response_model=TopicHub)
def topic_hub(
    slug: str,
    session: Session = Depends(require_session),
) -> TopicHub:
    """A topic hub: its top creators and publications. 404 if nothing covers it."""
    topic = _entity_graph.topics.get(slug)
    if topic is None:
        raise HTTPException(status_code=404, detail="Unknown topic")
    return TopicHub(
        slug=topic.id,
        name=topic.name,
        creators=[
            RelatedEntity(id=c.id, type="creator", name=c.name)
            for c in _entity_graph.creators_for_topic(slug, limit=12)
        ],
        publications=[
            _publication_brief(p) for p in _entity_graph.publications_for_topic(slug, limit=12)
        ],
    )


class SearchAnalytics(BaseModel):
    total_queries: int
    top_queries: list[dict]
    zero_result_queries: list[str]
    pending_discovery: int


@app.get("/analytics/searches", response_model=SearchAnalytics)
def analytics_searches(
    limit: int = Query(20, ge=1, le=100),
    session: Session = Depends(require_session),
) -> SearchAnalytics:
    """Aggregate search trends: most-searched queries, zero-result queries, and how
    many are queued for discovery. No per-user data."""
    return SearchAnalytics(**get_analytics_store().summary(limit=limit))


@app.post("/subscribe", response_model=SubscriptionState)
def subscribe(
    body: SubscriptionChange,
    session: Session = Depends(require_session),
    store: SubscriptionStore = Depends(get_subscription_store),
) -> SubscriptionState:
    newsletter = _catalog.by_id(body.newsletter_id)
    if newsletter is None:
        # `/discover` blends live Substack results in beside catalog rows, and
        # `NewsletterResult` has no `source` field — so the client cannot tell
        # them apart and sends only the id, exactly as it does for a catalog row.
        # `by_id` then misses and this used to 404 outright, before any signup was
        # attempted. Live results are the *majority* of what a search surfaces for
        # a niche query, and they are overwhelmingly Substack — the one provider
        # with a working handler — so this path was rejecting precisely the
        # subscribes that could have succeeded.
        #
        # Resolve it the way the search that surfaced it would: the live leg's
        # memo first, then the domain itself for a Substack subdomain.
        #
        # Only when the client sent no metadata. A /search/web result arrives
        # with a real scraped name, which is better than anything reconstructed
        # from a domain — so metadata still wins where it exists.
        if not (body.url and body.name):
            newsletter = live_by_domain(body.newsletter_id) or substack_newsletter_for(
                body.newsletter_id
            )
    if newsletter is None:
        # Genuinely unknown to us → a /search/web result, which the client does
        # pass metadata for. Remember it as a first-class subscription so catalog
        # and web newsletters behave identically. No provider signup — the
        # provider is unknown — so an honest handoff to its signup URL.
        if not body.url or not body.name:
            raise HTTPException(status_code=404, detail="Unknown newsletter")
        store.subscribe(
            session.user_id,
            body.newsletter_id,
            source="web",
            # Sanitize whatever the client scraped from the page <title> —
            # "​ | Site Name" chrome must never reach the Following list.
            name=clean_name(body.name, body.domain or body.newsletter_id),
            signup_url=body.url,
            price_cents=body.price_cents,
            period=body.period,
        )
        return SubscriptionState(
            newsletter_id=body.newsletter_id,
            subscribed=True,
            signupStatus=SignupOutcome.PENDING.value,
            signupUrl=body.url,
        )

    # Known newsletter (catalog or live-resolved): record the subscription with
    # any paid plan. Name and signup URL are passed for both — a live-resolved
    # row is not in the catalog, so without them the Following list would have
    # nothing to render, and the store COALESCEs so a catalog row is unaffected.
    store.subscribe(
        session.user_id,
        body.newsletter_id,
        source="catalog" if newsletter.source != "live" else "live",
        name=newsletter.name,
        signup_url=newsletter.signup_url,
        price_cents=body.price_cents,
        period=body.period,
    )

    # Then attempt a real provider signup when enabled (off in dev/CI). The
    # email is the user's hidden address; only fetched for a live attempt.
    outcome = SignupOutcome.PENDING
    if settings.signup_live and body.attempt_signup:
        email = _resolve_subscribe_email(session.user_id, body.subscribe_email)
        if email:
            outcome = attempt_signup(
                newsletter.provider,
                newsletter.domain,
                email,
                post_form,
                live=True,
                # The row's domain is its id, not necessarily its host — see
                # `endpoint_host`.
                signup_url=newsletter.signup_url,
            )
            # The only place the three-way outcome is observable. Without it the
            # split is real in the type and invisible in operation, which is the
            # state this change exists to leave. Provider and domain only — the
            # address is the user's hidden alias and never goes in a log line.
            logger.info(
                "provider signup: provider=%s domain=%s outcome=%s",
                newsletter.provider,
                newsletter.domain,
                outcome.value,
            )

    return SubscriptionState(
        newsletter_id=body.newsletter_id,
        subscribed=True,
        signupStatus=outcome.value,
        signupUrl=newsletter.signup_url,
    )


@app.post("/unsubscribe", response_model=SubscriptionState)
def unsubscribe(
    body: SubscriptionChange,
    session: Session = Depends(require_session),
    store: SubscriptionStore = Depends(get_subscription_store),
) -> SubscriptionState:
    store.unsubscribe(session.user_id, body.newsletter_id)
    return SubscriptionState(newsletter_id=body.newsletter_id, subscribed=False)


class CatalogSubscription(BaseModel):
    id: str
    name: str
    domain: str
    category: str
    signupUrl: str  # noqa: N815
    # What the user is paying (recorded from the payment portal), if anything.
    priceCents: int | None = None  # noqa: N815
    period: str | None = None


@app.get("/subscriptions", response_model=list[CatalogSubscription])
def list_subscriptions(
    session: Session = Depends(require_session),
    store: SubscriptionStore = Depends(get_subscription_store),
) -> list[CatalogSubscription]:
    """The user's subscriptions, enriched for a 'Following' section. Catalog
    newsletters are enriched from the catalog; web newsletters (not in the
    catalog) from their stored metadata. Catalog ids no longer present (e.g.
    removed from the seed) are skipped. Any paid-plan price the user recorded
    rides along (the cost tracker)."""
    entries = sorted(store.subscribed_entries(session.user_id), key=lambda e: e.newsletter_id)
    out: list[CatalogSubscription] = []
    for entry in entries:
        n = _catalog.by_id(entry.newsletter_id)
        if n is not None:
            out.append(
                CatalogSubscription(
                    id=n.id,
                    name=n.name,
                    domain=n.domain,
                    category=n.category,
                    signupUrl=n.signup_url,
                    priceCents=entry.price_cents,
                    period=entry.period,
                )
            )
        elif entry.source in ("web", "live"):
            # `live` is a newsletter the live discovery leg surfaced: not in the
            # catalog, so it renders from its stored metadata exactly like a web
            # result. Without this branch it would be silently dropped from the
            # Following list — subscribed, invisible.
            out.append(
                CatalogSubscription(
                    id=entry.newsletter_id,
                    name=entry.name or entry.newsletter_id,
                    domain=entry.newsletter_id,
                    category="From the web",
                    signupUrl=entry.signup_url or f"https://{entry.newsletter_id}/",
                    priceCents=entry.price_cents,
                    period=entry.period,
                )
            )
        # else: a stale catalog id no longer in the seed → skip.
    return out


# --- Discovery alerts + notifications -------------------------------------
# Follow a query + optional region; get a notification when a newsletter matches.


class AlertCreate(BaseModel):
    query: str = Field(..., min_length=1, max_length=200)
    region: str | None = Field(None, max_length=60)


class AlertFollowOut(BaseModel):
    id: str
    query: str
    region: str | None
    createdAt: str  # noqa: N815


class NotificationOut(BaseModel):
    id: str
    title: str
    body: str
    newsletterId: str | None  # noqa: N815
    read: bool
    createdAt: str  # noqa: N815


class NotificationList(BaseModel):
    notifications: list[NotificationOut]
    unreadCount: int  # noqa: N815


class MarkRead(BaseModel):
    id: str | None = None


def _top_match(
    user_id: str, query: str, region: str | None, store: SubscriptionStore
) -> Newsletter | None:
    """The best current catalog match for a query+region the user isn't already
    subscribed to — used to seed a freshly-created alert with a useful hit."""
    subscribed = store.subscribed_ids(user_id)
    for hit in _index.search(query, limit=10, region=region):
        if hit.newsletter.id not in subscribed:
            return hit.newsletter
    return None


@app.post("/alerts", response_model=AlertFollowOut)
def create_alert(
    body: AlertCreate,
    session: Session = Depends(require_session),
    alerts: AlertStore = Depends(get_alert_store),
    store: SubscriptionStore = Depends(get_subscription_store),
) -> AlertFollowOut:
    query = body.query.strip()
    follow = alerts.add_follow(session.user_id, query, body.region)
    where = f" in {body.region}" if body.region else ""
    # Surface the best current match so the new alert is immediately useful, or a
    # confirmation when nothing matches yet. (When the crawler later adds new /
    # newly-hot newsletters, the same matching fans out to every standing follow.)
    match = _top_match(session.user_id, query, body.region, store)
    if match is not None:
        alerts.add_notification(
            session.user_id,
            title=f"New match for “{query}”{where}",
            body=f"{match.name} — {match.subscribers:,} readers · {match.region}",
            newsletter_id=match.id,
        )
    else:
        alerts.add_notification(
            session.user_id,
            title=f"Alert set for “{query}”{where}",
            body="No newsletters match yet — you'll be notified when one appears.",
            newsletter_id=None,
        )
    return AlertFollowOut(
        id=follow.id, query=follow.query, region=follow.region, createdAt=follow.created_at
    )


@app.get("/alerts", response_model=list[AlertFollowOut])
def list_alerts(
    session: Session = Depends(require_session),
    alerts: AlertStore = Depends(get_alert_store),
) -> list[AlertFollowOut]:
    return [
        AlertFollowOut(id=f.id, query=f.query, region=f.region, createdAt=f.created_at)
        for f in alerts.list_follows(session.user_id)
    ]


@app.delete("/alerts/{follow_id}")
def delete_alert(
    follow_id: str,
    session: Session = Depends(require_session),
    alerts: AlertStore = Depends(get_alert_store),
) -> dict[str, bool]:
    alerts.remove_follow(session.user_id, follow_id)
    return {"ok": True}


@app.get("/notifications", response_model=NotificationList)
def list_notifications_endpoint(
    session: Session = Depends(require_session),
    alerts: AlertStore = Depends(get_alert_store),
) -> NotificationList:
    items = alerts.list_notifications(session.user_id)
    return NotificationList(
        notifications=[
            NotificationOut(
                id=n.id,
                title=n.title,
                body=n.body,
                newsletterId=n.newsletter_id,
                read=n.read,
                createdAt=n.created_at,
            )
            for n in items
        ],
        unreadCount=alerts.unread_count(session.user_id),
    )


@app.post("/notifications/read")
def mark_notifications_read(
    body: MarkRead,
    session: Session = Depends(require_session),
    alerts: AlertStore = Depends(get_alert_store),
) -> dict[str, bool]:
    alerts.mark_read(session.user_id, body.id)
    return {"ok": True}
