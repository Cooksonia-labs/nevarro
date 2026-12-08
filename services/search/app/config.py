"""Service configuration, read from the environment.

Verifies the Node API's sessions — with ``JWT_PUBLIC_KEY`` (preferred) or the
shared ``JWT_SECRET`` — and shares DATABASE_URL so the catalog can fold in
senders Nevarro has already seen.
"""

from __future__ import annotations

from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    # Mirrors NODE_ENV on the Node services, which bake it into their images.
    # Only "production" arms assert_production_ready() below.
    environment: str = "development"

    # HS256 verification secret, shared with the Node API. Holding it also lets
    # this service *forge* sessions, so once jwt_public_key is set, leave this
    # unset here (empty disables HS256). See app/auth.py and F-8.
    jwt_secret: str = "replace-me-with-a-32-character-dev-secret"
    # ES256 verification key: the public half of the API's JWT_SIGNING_KEY
    # (`pnpm --filter @nevarro/api jwt-keygen`). Verifies, cannot sign.
    jwt_public_key: str = ""
    # Name of the session cookie the web app sends (matches apps/api).
    session_cookie_name: str = "flimsi_session"
    # Allowed browser origin for CORS (the web app).
    web_origin: str = "http://localhost:5173"
    # Shared Postgres connection (used from Phase 2+ to fold in seen senders).
    database_url: str | None = None
    # Port uvicorn binds; Railway injects PORT.
    port: int = 8090
    # Level for this service's own (`nevarro.*`) loggers. INFO by default: the
    # boot lines naming which index won, which interpreter was built, and how
    # many learned lexicon entries loaded ARE the diagnostic surface, and they
    # are cheap. Set to WARNING only if the volume ever becomes a problem —
    # nothing configured logging at all before, which is why three separate
    # "armed but learning nothing" episodes could not be told apart.
    log_level: str = "INFO"
    # When true, /subscribe attempts a real programmatic subscribe on supported
    # providers (Substack). Off by default so dev/CI never fire real subscribes;
    # enable in production.
    signup_live: bool = False
    # When true, blend semantic (model2vec) similarity into ranking. Off by
    # default so dev/CI don't download model weights; enable in production (the
    # model is baked into the Docker image).
    semantic_enabled: bool = False
    # When true, /discover blends a LIVE search of the newsletter web (Substack's
    # search API) into results at query time — so any query, even a niche the
    # crawler never reached, returns fresh on-topic newsletters. Off by default so
    # dev/CI never hit the network; enabled in production via env.
    live_search_enabled: bool = False
    # When true, a background task periodically resolves a logo for every catalog
    # newsletter that has none and re-checks the ones that do (see
    # `logo_resolve.py`). Off by default so dev/CI never hit the network; enabled
    # in production via env — this is what keeps logo coverage from decaying as
    # the catalog grows, with no manual script run.
    logo_sweep_enabled: bool = False
    # Hours between sweeps.
    logo_sweep_interval_hours: int = 6
    # When true, a background task keeps a digest of what the world is talking
    # about today and scores our own categories against it (see `trending.py`),
    # which the recommender reads as its `trend` signal. Off by default so dev/CI
    # never hit the network; enabled in production via env.
    trend_refresh_enabled: bool = False
    # Hours between trend refreshes. The news cycle is faster than the logo
    # sweep's, and the digest is three cheap feed reads.
    trend_refresh_interval_hours: int = 3
    # Max pages of live results to pull per query (each ~20 newsletters). Live
    # search stops early once it has enough to fill the requested limit; this caps
    # how far it will paginate for a big limit.
    live_search_max_pages: int = 15
    # Credentials for the query interpreter (`interpret.py`), which learns what an
    # unknown search query means and writes it into the query lexicon. Only the one
    # matching the resolved provider is read. Empty = the deterministic path only:
    # the shipped seed lexicon, and no model calls ever.
    # `anthropic_api_key` is still unused by the entity-enrichment work in
    # followups/entity-ai-enrichment.md.
    anthropic_api_key: str = ""
    gemini_api_key: str = ""
    # Master switch. Off by default so dev/CI never call out even if a key happens
    # to be present in the environment — BOTH this and the provider's key are
    # required before a single request is made.
    query_ai_enabled: bool = False
    # Which vendor answers. `AI_PROVIDER` is the platform-wide setting — apps/api
    # and the worker already read it, and both are set to `gemini` — so search
    # reads the same name rather than inventing a second one for one concept.
    # `QUERY_AI_PROVIDER` stays as a narrower override for when search alone must
    # differ. Specific wins, then shared, then the default, which is the vendor
    # deployment already runs, so this service never quietly introduces a second
    # vendor relationship. Resolution lives in `interpret.resolve_provider`.
    ai_provider: str = ""
    query_ai_provider: str = ""
    # Empty = the selected provider's own default. Deliberately not one shared
    # string: a claude-* id sent to Gemini is an instant 404, and vice versa.
    query_ai_model: str = ""
    # Whole-request deadline. Generous because the call is already off the response
    # path; the point is to bound a hung connection, not to race the searcher.
    query_ai_timeout: float = 30.0
    # Typesense — the catalog search backend. When `typesense_host` is set the
    # service indexes the catalog into Typesense and answers /discover from it
    # (typo-tolerant keyword + faceting at scale). When unset it falls back to
    # the in-memory BM25 index, so dev/CI without a Typesense server still work.
    typesense_host: str = ""
    typesense_port: int = 8108
    typesense_protocol: str = "http"
    # Admin key — server-side only, never exposed to the browser.
    typesense_api_key: str = ""
    # Collection the catalog newsletters are indexed into (/discover).
    typesense_collection: str = "newsletters"
    # Entity-layer collections (/search): creators, publications, and content.
    # When `typesense_host` is set these back the entity index; otherwise the
    # in-memory entity index serves, so dev/CI need no Typesense.
    typesense_entities_collection: str = "entities"
    typesense_publications_collection: str = "publications"
    typesense_content_collection: str = "content"
    # Collection of ingested editions the Node API indexes; this is what
    # /search/web searches. Open-web breadth comes from the crawler-grown catalog
    # (/discover), not a live third-party web search.
    typesense_issues_collection: str = "newsletter_issues"
    # Seconds before a Typesense call gives up (search or import).
    typesense_timeout: float = 3.0
    # Dimensions of an externally-computed embedding vector on the catalog
    # collection, for semantic / hybrid search. 0 (default) = no vector field,
    # so no embedding dimension is baked in until a model is chosen. Set to the
    # model's width (e.g. 256 for model2vec potion-base) to provision the field.
    typesense_embed_dimensions: int = 0
    # Cloudflare R2 (S3-compatible) — only needed by the crawl job to read stored
    # issue HTML. Optional; the running service never touches R2.
    r2_account_id: str = ""
    r2_access_key_id: str = ""
    r2_secret_access_key: str = ""
    r2_bucket: str = ""


@lru_cache
def get_settings() -> Settings:
    return Settings()


# Shipped in the repo's .env.example. Anything still equal to this is a value
# someone copied, not a value someone chose.
PLACEHOLDER_JWT_SECRET = "replace-me-with-a-32-character-dev-secret"

_LOCAL_HOSTNAMES = ("localhost", "127.0.0.1")


def assert_production_ready(settings: Settings) -> None:
    """Refuse to serve with a configuration that is unsafe in production.

    The Node API has had this since the deploy work started
    (``assertProductionReady`` in ``apps/api/src/config.ts``); this service had
    nothing, and its defaults are worse than the API's.

    ``jwt_secret`` is the one that matters. It defaults to the placeholder that
    is published in this repository, and this service verifies the *same*
    session cookies the API issues. Deployed without it set, the service does
    not fail — it accepts sessions forged with a public secret, and it accepts
    them quietly. That is an authentication bypass whose only symptom is
    everything appearing to work.

    ``web_origin`` is a correctness failure rather than a security one, but it
    is silent in the same way: the wrong value blocks every browser call from
    the app at CORS, and the service logs nothing because it never sees them.

    ``signup_live`` is a *warning*, not a failure. Off means publisher signup is
    inert, which is a deliberate choice for a soft launch — not something to
    refuse to boot over.
    """
    if settings.environment != "production":
        return

    problems: list[str] = []

    public_key = settings.jwt_public_key.strip()
    secret = settings.jwt_secret.strip()
    if public_key:
        # ES256 is configured. Importing here keeps config free of the auth
        # module at import time (auth imports config).
        from .auth import load_session_public_key

        try:
            load_session_public_key(public_key)
        except ValueError as exc:
            problems.append(str(exc))
        # An empty secret or the untouched placeholder both mean "HS256 off"
        # (`hs256_secret` refuses the placeholder in production). A real but
        # short secret is a misconfiguration either way.
        if secret and secret != PLACEHOLDER_JWT_SECRET and len(secret) < 32:
            problems.append("JWT_SECRET must be at least 32 characters, or unset to disable HS256.")
    elif secret == PLACEHOLDER_JWT_SECRET:
        problems.append(
            "JWT_SECRET is still the .env.example placeholder — it is published in the "
            "repo, so sessions forged with it would be accepted. Set JWT_PUBLIC_KEY "
            "(preferred) or the same secret the API and worker use."
        )
    elif len(secret) < 32:
        problems.append("JWT_SECRET must be at least 32 characters (it must match the API's).")

    if any(host in settings.web_origin for host in _LOCAL_HOSTNAMES):
        problems.append(
            f"WEB_ORIGIN points at localhost ({settings.web_origin!r}) — every browser "
            "call from the app would be blocked by CORS. Set the production web origin."
        )

    if problems:
        raise RuntimeError(
            "Unsafe production configuration:\n"
            + "\n".join(f"  {problem}" for problem in problems)
        )
