"""Typesense-backed catalog search — a drop-in for `NewsletterSearchIndex`.

Indexes the newsletter catalog into a Typesense collection and answers
`/discover` from it, giving typo-tolerant keyword matching, prefix
search-as-you-type, and region faceting that scale past the in-memory BM25
index as the crawler grows the catalog.

It exposes the same `.search(query, limit, region) -> list[SearchHit]` shape as
`NewsletterSearchIndex`, so `main.py`'s endpoints and alert matching are
unchanged. Typesense does the *matching and ranking*; the in-memory `Catalog`
stays the source of the rich `Newsletter` objects (so the wire response is
byte-identical to the in-memory path). When Typesense is unreachable **at startup** the caller
falls back to the in-memory index, so search never hard-depends on it booting.

The fallback is startup-only: `main._build_index` picks an index once at import
and nothing re-evaluates it, so Typesense going away *after* boot is not caught
here. Narrowed rather than widened deliberately — making it a runtime fallback is
a real change (detection, retry, and when to switch back), not a comment fix.

Ranking mirrors the in-memory blend: Typesense `_text_match` (keyword relevance,
prefix + typo aware) with `rank_score` — an authority+popularity blend baked in
at index time — breaking ties toward well-cited, widely-read newsletters. The
region-word handling ("popular canadian newsletters" → Canada facet, no keyword
terms) reuses `search.py` so behaviour matches the in-memory index.

Semantic (model2vec) similarity isn't folded into ranking yet, but the schema is
AI-ready: an optional external-vector `embedding` field is provisioned when
`typesense_embed_dimensions` is set, alongside topic/summary/score placeholders
an enrichment pass fills later (see the search-engine follow-up).
"""

from __future__ import annotations

import logging

from .catalog import Catalog, Newsletter
from .lexicon import Lexicon
from .search import (
    NewsletterSearchIndex,
    SearchHit,
    rewrite_query,
    tokenize,
)

logger = logging.getLogger("nevarro.search.typesense")


def _sort_by(hints: tuple[str, ...], *, browse: bool) -> str:
    """Sort clause, with any category hint as a leading `_eval` tier.

    `_eval` is Typesense's idiomatic boost-without-filtering: hinted rows sort
    into the top tier while everything else still comes back below them. That
    matches the in-memory path's rule that a hint reorders and never admits or
    hides."""
    tail = "rank_score:desc" if browse else "_text_match:desc,rank_score:desc"
    if not hints:
        return tail
    clause = ",".join(f"`{h}`" for h in hints)
    return f"_eval(category:=[{clause}]):desc,{tail}"

# Fields searched, most-signal-first, with matching weights. Author is weighted
# level with the name so typing a writer's name ranks their newsletters first
# (the in-memory index gives an author match a similar over-the-top bonus).
_QUERY_BY = "name,author,keywords,category,description,label"
_QUERY_BY_WEIGHTS = "6,6,4,3,2,1"

# rank_score = authority + popularity, baked in at index time so a single numeric
# sort reproduces the in-memory browse ranking and breaks keyword ties.
_AUTHORITY_WEIGHT = NewsletterSearchIndex.AUTHORITY_WEIGHT
_POPULARITY_WEIGHT = NewsletterSearchIndex.POPULARITY_WEIGHT


# Version of the AI-metadata field set (mirrors the Node issues index). Bump
# when the enrichment fields below change so a re-enrichment pass can find stale
# docs via `enrichment_version < ENRICHMENT_VERSION`.
ENRICHMENT_VERSION = 1


def collection_schema(name: str, *, embed_dimensions: int = 0) -> dict:
    """The Typesense collection schema for the newsletter catalog. `id` is the
    domain (unique per newsletter) so re-imports upsert cleanly and dedupe is
    free.

    `embed_dimensions > 0` provisions an optional external-vector `embedding`
    field for semantic / hybrid search (populated later by an enrichment pass);
    left at 0 there's no vector field, so no dimension is baked in.
    """
    fields = [
        {"name": "name", "type": "string"},
        {"name": "label", "type": "string"},
        {"name": "category", "type": "string"},
        {"name": "description", "type": "string"},
        {"name": "author", "type": "string"},
        {"name": "keywords", "type": "string[]"},
        {"name": "region", "type": "string", "facet": True},
        {"name": "subscribers", "type": "int32"},
        {"name": "pagerank", "type": "float"},
        {"name": "rank_score", "type": "float"},
        # --- AI / semantic metadata (populated by a later enrichment pass) ---
        # Optional placeholders so newsletter-level AI summaries, semantic
        # search, preference matching, recommendations, and agent-based search
        # can land without a schema migration. Nothing populates them yet.
        {"name": "topics", "type": "string[]", "facet": True, "optional": True},
        {"name": "entities", "type": "string[]", "facet": True, "optional": True},
        {"name": "summary", "type": "string", "optional": True},
        {"name": "importance_score", "type": "float", "optional": True},
        {"name": "engagement_score", "type": "float", "optional": True},
        {"name": "enrichment_version", "type": "int32", "optional": True},
    ]
    if embed_dimensions > 0:
        fields.append(
            {
                "name": "embedding",
                "type": "float[]",
                "num_dim": embed_dimensions,
                "optional": True,
            }
        )
    return {
        "name": name,
        "fields": fields,
        "default_sorting_field": "rank_score",
    }


def _rank_score(n: Newsletter) -> float:
    return _AUTHORITY_WEIGHT * n.pagerank + _POPULARITY_WEIGHT * n.popularity


def newsletter_document(n: Newsletter) -> dict:
    """One catalog newsletter → its Typesense document."""
    return {
        "id": n.id,
        "name": n.name,
        "label": n.domain.split(".")[0],
        "category": n.category,
        "description": n.description,
        "author": n.author,
        "keywords": list(n.keywords),
        "region": n.region,
        "subscribers": int(n.subscribers),
        "pagerank": float(n.pagerank),
        "rank_score": _rank_score(n),
        # AI-metadata defaults — an unenriched newsletter still has well-defined
        # facets + sort keys. A later enrichment pass overwrites these (and adds
        # summary / embedding) via an upsert.
        "topics": [],
        "entities": [],
        "importance_score": 0.0,
        "engagement_score": 0.0,
    }


class TypesenseCatalogIndex:
    """Ranks the catalog via Typesense. Same interface as `NewsletterSearchIndex`.

    `reindex()` (idempotent, upsert-based) must have run — at startup or via the
    reindex script — before search returns anything.
    """

    def __init__(
        self,
        catalog: Catalog,
        client,
        collection: str,
        *,
        embed_dimensions: int = 0,
        lexicon: Lexicon | None = None,
    ) -> None:
        self._catalog = catalog
        self._client = client
        self._collection = collection
        # World knowledge for query rewriting, shared with the in-memory path.
        self._lexicon = lexicon
        # >0 provisions an optional external-vector `embedding` field for
        # semantic search (off by default — see collection_schema).
        self._embed_dimensions = embed_dimensions
        # Domain → the rich Newsletter, so a Typesense hit maps back to the same
        # object the in-memory path returns (identical wire response).
        self._by_id: dict[str, Newsletter] = {n.id: n for n in catalog.newsletters}

    # -- indexing -----------------------------------------------------------

    def ensure_collection(self, *, recreate: bool = False) -> None:
        """Create the collection if absent. `recreate=True` drops it first for a
        clean rebuild (schema changes)."""
        import typesense.exceptions as tex

        if recreate:
            try:
                self._client.collections[self._collection].delete()
            except tex.ObjectNotFound:
                pass
        try:
            self._client.collections.create(
                collection_schema(self._collection, embed_dimensions=self._embed_dimensions)
            )
        except tex.ObjectAlreadyExists:
            pass

    def reindex(self, *, recreate: bool = False) -> int:
        """(Re)build the collection from the catalog. Upserts every newsletter,
        so it's safe to run repeatedly (e.g. every startup). Returns the number
        of documents imported."""
        self.ensure_collection(recreate=recreate)
        documents = [newsletter_document(n) for n in self._catalog.newsletters]
        if not documents:
            return 0
        results = self._client.collections[self._collection].documents.import_(
            documents, {"action": "upsert"}
        )
        failed = [r for r in results if not r.get("success")]
        if failed:
            logger.warning("typesense import: %d/%d docs failed", len(failed), len(results))
        return len(results) - len(failed)

    def num_documents(self) -> int:
        """Live document count in the collection (for health/diagnostics)."""
        info = self._client.collections[self._collection].retrieve()
        return int(info.get("num_documents", 0))

    # -- querying -----------------------------------------------------------

    def search(
        self, query: str, limit: int = 20, region: str | None = None
    ) -> list[SearchHit]:
        if not tokenize(query):
            return []

        # Region facets, filler stripping and lexicon expansion all come from
        # `rewrite_query`, above the index, so this path and the in-memory one
        # apply identical rules. An explicit region param still wins.
        rw = rewrite_query(query, self._lexicon)
        if region is None:
            region = rw.region
        browse = rw.is_browse

        # Literal and expansion terms go in one bag. Typesense has no per-term
        # weighting inside a single query, so this path cannot reproduce the
        # in-memory ranker's explicit 0.60/0.24 split — `_text_match` already
        # rewards matching more and rarer query tokens, which usually puts a
        # literal match above an expansion-only one, but "usually" is a weaker
        # guarantee than the BM25 path's arithmetic one. Typesense is not
        # deployed today (docs/OPEN-ITEMS.md); when it is, the fix is a
        # two-query multi_search with the legs weighted on our side.
        params: dict[str, object] = {
            "q": "*" if browse else " ".join((*rw.terms, *rw.expansion_terms)),
            "query_by": _QUERY_BY,
            "query_by_weights": _QUERY_BY_WEIGHTS,
            # Typesense does prefix matching natively; `_prefix_terms` on the
            # in-memory index is the substitute for exactly this.
            "prefix": "false" if browse else "true",
            "per_page": min(max(limit, 1), 250),
            "sort_by": _sort_by(rw.category_hints, browse=browse),
        }
        # Region is the ONLY filter. A category hint is a guess, and `filter_by`
        # hides rather than reorders — a wrong guess must never remove results.
        if region:
            params["filter_by"] = f"region:=`{region}`"

        response = self._client.collections[self._collection].documents.search(params)
        return self._to_hits(response, browse=browse, limit=limit)

    def _to_hits(self, response: dict, *, browse: bool, limit: int) -> list[SearchHit]:
        hits: list[SearchHit] = []
        raw_hits = response.get("hits", [])
        # Normalize keyword relevance to [0,1] against the top hit so the emitted
        # score reads sensibly; browse mode has no text match, so use rank_score.
        top_match = raw_hits[0].get("text_match") if raw_hits and not browse else None
        for hit in raw_hits:
            doc = hit.get("document", {})
            newsletter = self._by_id.get(doc.get("id"))
            if newsletter is None:
                continue  # indexed but no longer in the catalog (stale) — skip
            if browse:
                score = float(doc.get("rank_score", 0.0))
            else:
                match = hit.get("text_match") or 0
                score = (match / top_match) if top_match else 0.0
            hits.append(SearchHit(newsletter=newsletter, score=score))
        return hits[:limit]


def build_client(settings):
    """A Typesense client from settings, or None when no host is configured."""
    if not settings.typesense_host:
        return None
    import typesense

    return typesense.Client(
        {
            "nodes": [
                {
                    "host": settings.typesense_host,
                    "port": str(settings.typesense_port),
                    "protocol": settings.typesense_protocol,
                }
            ],
            "api_key": settings.typesense_api_key,
            "connection_timeout_seconds": settings.typesense_timeout,
        }
    )
