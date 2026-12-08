"""In-memory entity search index — BM25 over creators + publications.

Ranks the entity graph for a query and returns *typed* hits (creator vs
publication). Both entity kinds are indexed together; `Intent` only nudges which
kind ranks first. Mirrors `NewsletterSearchIndex` (same tokenizer + prefix
expansion) so search-as-you-type behaves consistently. A Typesense-backed entity
index (the `entities`/`publications` collections) can replace this at scale
without changing the query path — this is the interface everything else builds on.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import TYPE_CHECKING, Sequence

from rank_bm25 import BM25Okapi

from .embeddings import Embedder, cosine_all, unit_matrix
from .entities import Creator, EntityGraph, EntityType, Publication
from .intent import Intent
from .matching import last_term_prefix_candidates
from .search import _normalize, rewrite_query, tokenize

if TYPE_CHECKING:
    from .lexicon import Lexicon

logger = logging.getLogger("nevarro.search.entity_index")


@dataclass(frozen=True)
class EntityHit:
    entity: Creator | Publication
    entity_type: EntityType
    score: float


class EntitySearchIndex:
    """Rank creators + publications for a query. Rebuilt when the graph changes."""

    # An intent match promotes that entity kind above incidental text matches of
    # the other kind (a person query ranks the creator above their publications).
    _INTENT_BOOST = {
        Intent.CREATOR: EntityType.CREATOR,
        Intent.PUBLICATION: EntityType.PUBLICATION,
    }
    INTENT_MULTIPLIER = 1.6
    BM25_WEIGHT = 0.6
    SEMANTIC_WEIGHT = 0.5
    # An entity with no keyword match still qualifies if it's at least this
    # semantically close — so "AI researcher" finds a creator whose text says
    # "machine learning" without the word "researcher". Same model + floor as the
    # catalog index.
    SEMANTIC_FLOOR = 0.40

    # A prefix guess ("codie" on the way to "codiesanchez") scored on its own leg,
    # well below a term the user actually finished typing. Mirrors PREFIX_WEIGHT
    # in `NewsletterSearchIndex` — this index used to fold completions into the
    # same flat BM25 call, which is the bug the catalog index had already fixed.
    PREFIX_WEIGHT = 0.15
    # Lexicon world-knowledge terms, same relationship to BM25_WEIGHT as the
    # catalog index: a perfect expansion match can never reach a literal one.
    EXPANSION_WEIGHT = 0.24

    def __init__(
        self,
        graph: EntityGraph,
        embedder: Embedder | None = None,
        *,
        lexicon: "Lexicon | None" = None,
    ) -> None:
        self._lexicon = lexicon
        self._entities: list[Creator | Publication] = [
            *graph.creators.values(),
            *graph.publications.values(),
        ]
        self._corpus = [tokenize(e.search_text) for e in self._entities]
        self._bm25 = BM25Okapi(self._corpus) if self._corpus else None
        self._vocab: set[str] = {tok for doc in self._corpus for tok in doc}
        self._pos: dict[str, int] = {e.id: i for i, e in enumerate(self._entities)}
        # Semantic embeddings (optional; gated by SEMANTIC_ENABLED in prod so
        # dev/CI never download the model). Powers semantic search + related().
        self._embedder = embedder
        self._embeddings: list[list[float]] | None = None
        # Row-normalized `(N, D)` copy, so scoring is one matrix product rather
        # than N pure-Python cosines. Built once here; `search()` and `related()`
        # both read it, and `related()` is called once per hit.
        self._matrix = None
        if embedder is not None and self._entities:
            self._embeddings = embedder.embed([e.search_text for e in self._entities])
            self._matrix = unit_matrix(self._embeddings)

    def _prefix_terms(
        self, terms: Sequence[str], *, resolved: frozenset[str] = frozenset()
    ) -> list[str]:
        """Completions for the word the user may still be typing ("codie" →
        "codiesanchez"), scored on their own leg by the caller.

        This was `_expand`: every term expanded into every vocabulary token
        sharing its prefix, all of it summed into one `BM25Okapi.get_scores`
        call — a verbatim copy of the bug the catalog index had already fixed,
        left behind because the fix was applied per-file instead of to the
        operation. See `matching.py`.
        """
        return last_term_prefix_candidates(terms, self._vocab, resolved=resolved)

    def search(
        self, query: str, *, intent: Intent = Intent.GENERIC, limit: int = 20
    ) -> list[EntityHit]:
        if not tokenize(query) or self._bm25 is None:
            return []

        # Same rewrite the catalog index uses, so both surfaces answer a query
        # the same way. This index used to tokenize the raw query and embed the
        # raw query, so the lexicon reached /discover and not /search — and
        # /search renders ABOVE the catalog results in the Discover panel.
        rw = rewrite_query(query, self._lexicon)
        terms = list(rw.terms)
        prefix_terms = self._prefix_terms(terms, resolved=rw.lexicon_tokens)

        zeros = [0.0] * len(self._entities)
        literal = self._bm25.get_scores(terms) if terms else zeros
        expansion = (
            self._bm25.get_scores(list(rw.expansion_terms)) if rw.expansion_terms else zeros
        )
        prefix = self._bm25.get_scores(prefix_terms) if prefix_terms else zeros
        literal_top = max(literal) if len(literal) else 0.0
        expansion_top = max(expansion) if len(expansion) else 0.0
        prefix_top = max(prefix) if len(prefix) else 0.0

        semantic: list[float] = list(zeros)
        if self._embedder is not None and self._matrix is not None:
            query_vec = self._embedder.embed([rw.semantic_text])[0]
            import numpy as np

            semantic = np.maximum(cosine_all(self._matrix, query_vec), 0.0).tolist()

        boosted_kind = self._INTENT_BOOST.get(intent)
        hits: list[EntityHit] = []
        for i, entity in enumerate(self._entities):
            bm25_norm = _normalize(literal, i, literal_top)
            expansion_norm = _normalize(expansion, i, expansion_top)
            prefix_norm = _normalize(prefix, i, prefix_top)
            sem = semantic[i]
            if (
                bm25_norm <= 0
                and expansion_norm <= 0
                and prefix_norm <= 0
                and sem < self.SEMANTIC_FLOOR
            ):
                continue
            score = (
                self.BM25_WEIGHT * bm25_norm
                + self.EXPANSION_WEIGHT * expansion_norm
                + self.PREFIX_WEIGHT * prefix_norm
                + self.SEMANTIC_WEIGHT * sem
            )
            kind = entity.entity_type
            if boosted_kind is not None and kind == boosted_kind:
                score *= self.INTENT_MULTIPLIER
            hits.append(EntityHit(entity=entity, entity_type=kind, score=score))
        hits.sort(key=lambda h: h.score, reverse=True)
        return hits[:limit]

    def related(self, entity_id: str, *, limit: int = 6) -> list[Creator | Publication]:
        """Entities most similar to `entity_id` (same kind), by embedding cosine.
        Empty without an embedder — the caller falls back to shared-topic overlap."""
        if self._embeddings is None or self._matrix is None:
            return []
        i = self._pos.get(entity_id)
        if i is None:
            return []
        base = self._embeddings[i]
        kind = self._entities[i].entity_type
        # One matrix product for the whole corpus, then filter. This is called
        # once per returned hit — at limit=30 the old per-pair loop was thirty
        # full-corpus pure-Python sweeps on a single request.
        sims = cosine_all(self._matrix, base)
        scored: list[tuple[float, Creator | Publication]] = [
            (float(sims[j]), entity)
            for j, entity in enumerate(self._entities)
            if j != i and entity.entity_type == kind
        ]
        scored.sort(key=lambda s: s[0], reverse=True)
        return [entity for score, entity in scored[:limit] if score > 0]


# --- Typesense-backed entity index (scale path) -----------------------------
#
# The in-memory index above rebuilds BM25 per process; at scale the entity graph
# lives in Typesense collections. Three collections mirror the audit's design:
# `entities` (creators), `publications`, and `content` (declared now, populated by
# the ingestion/AI increments). Each carries the same AI-ready placeholders as the
# catalog collection so semantic/enrichment can land without a schema migration.

# Version of the entity AI-metadata field set; bump on change for re-enrichment.
ENTITY_ENRICHMENT_VERSION = 1


def _ai_fields() -> list[dict]:
    return [
        {"name": "summary", "type": "string", "optional": True},
        {"name": "importance_score", "type": "float", "optional": True},
        {"name": "enrichment_version", "type": "int32", "optional": True},
    ]


def entities_collection_schema(name: str) -> dict:
    """Creators. `id` is the creator slug so re-imports upsert cleanly."""
    return {
        "name": name,
        "fields": [
            {"name": "name", "type": "string"},
            {"name": "aliases", "type": "string[]"},
            {"name": "description", "type": "string"},
            {"name": "topics", "type": "string[]", "facet": True},
            {"name": "website", "type": "string", "optional": True},
            {"name": "rank_score", "type": "float"},
            *_ai_fields(),
        ],
        "default_sorting_field": "rank_score",
    }


def publications_collection_schema(name: str) -> dict:
    """Publications. `id` is the domain (unique)."""
    return {
        "name": name,
        "fields": [
            {"name": "title", "type": "string"},
            {"name": "creator_name", "type": "string"},
            {"name": "description", "type": "string"},
            {"name": "category", "type": "string", "facet": True},
            {"name": "topics", "type": "string[]", "facet": True},
            {"name": "domain", "type": "string"},
            {"name": "platform", "type": "string", "facet": True},
            {"name": "subscribers", "type": "int32"},
            {"name": "rank_score", "type": "float"},
            *_ai_fields(),
        ],
        "default_sorting_field": "rank_score",
    }


def content_collection_schema(name: str, *, embed_dimensions: int = 0) -> dict:
    """Content (posts/editions) — declared for the ingestion/AI increments so it
    lands without a migration. Nothing populates it yet."""
    fields = [
        {"name": "title", "type": "string"},
        {"name": "summary", "type": "string", "optional": True},
        {"name": "author", "type": "string", "optional": True},
        {"name": "publication_id", "type": "string", "facet": True, "optional": True},
        {"name": "creator_id", "type": "string", "facet": True, "optional": True},
        {"name": "url", "type": "string", "optional": True},
        {"name": "topics", "type": "string[]", "facet": True, "optional": True},
        {"name": "published_at", "type": "int64", "optional": True},
        {"name": "rank_score", "type": "float"},
    ]
    if embed_dimensions > 0:
        fields.append(
            {"name": "embedding", "type": "float[]", "num_dim": embed_dimensions, "optional": True}
        )
    return {"name": name, "fields": fields, "default_sorting_field": "rank_score"}


def creator_document(c: Creator, rank_score: float) -> dict:
    return {
        "id": c.id,
        "name": c.name,
        "aliases": list(c.aliases),
        "description": c.description,
        "topics": list(c.topics),
        "website": c.website,
        "rank_score": float(rank_score),
    }


def publication_document(p: Publication) -> dict:
    return {
        "id": p.id,
        "title": p.title,
        "creator_name": p.creator_name,
        "description": p.description,
        "category": p.category,
        "topics": list(p.topics),
        "domain": p.domain,
        "platform": p.platform,
        "subscribers": int(p.subscribers),
        "rank_score": float(p.subscribers),
    }


class TypesenseEntityIndex:
    """Ranks the entity graph via Typesense. Same `.search(query, intent, limit)
    interface as `EntitySearchIndex`, so the query path is unchanged.

    Creators go in the `entities` collection, publications in `publications`; a
    query searches both, normalizes each collection's keyword relevance, applies
    the intent boost, and maps hits back to the in-memory graph entities (so the
    wire response is identical to the in-memory path). `reindex()` must have run.
    """

    _ENTITY_QUERY_BY = "name,aliases,description,topics"
    _PUB_QUERY_BY = "title,creator_name,description,category,topics"

    def __init__(self, graph: EntityGraph, client, *, entities: str, publications: str) -> None:
        self._graph = graph
        self._client = client
        self._entities_coll = entities
        self._pubs_coll = publications
        self._creators_by_id = dict(graph.creators)
        self._pubs_by_id = dict(graph.publications)

    def _creator_rank(self, creator: Creator) -> float:
        """A creator's authority ≈ the reach of everything they publish."""
        return float(sum(p.subscribers for p in self._graph.publications_for_creator(creator.id)))

    def ensure_collections(self, *, recreate: bool = False) -> None:
        import typesense.exceptions as tex

        for name, schema in (
            (self._entities_coll, entities_collection_schema(self._entities_coll)),
            (self._pubs_coll, publications_collection_schema(self._pubs_coll)),
        ):
            if recreate:
                try:
                    self._client.collections[name].delete()
                except tex.ObjectNotFound:
                    pass
            try:
                self._client.collections.create(schema)
            except tex.ObjectAlreadyExists:
                pass

    def reindex(self, *, recreate: bool = False) -> int:
        self.ensure_collections(recreate=recreate)
        creators = [
            creator_document(c, self._creator_rank(c)) for c in self._graph.creators.values()
        ]
        pubs = [publication_document(p) for p in self._graph.publications.values()]
        total = 0
        for coll, docs in ((self._entities_coll, creators), (self._pubs_coll, pubs)):
            if not docs:
                continue
            results = self._client.collections[coll].documents.import_(docs, {"action": "upsert"})
            failed = [r for r in results if not r.get("success")]
            if failed:
                logger.warning("entity import %s: %d/%d failed", coll, len(failed), len(results))
            total += len(results) - len(failed)
        return total

    def _search_collection(self, coll, query_by, by_id, kind, query, limit):
        params = {
            "q": query,
            "query_by": query_by,
            "per_page": min(max(limit, 1), 250),
            "sort_by": "_text_match:desc,rank_score:desc",
        }
        response = self._client.collections[coll].documents.search(params)
        raw = response.get("hits", [])
        top = raw[0].get("text_match") if raw else None
        out: list[EntityHit] = []
        for hit in raw:
            entity = by_id.get(hit.get("document", {}).get("id"))
            if entity is None:
                continue
            match = hit.get("text_match") or 0
            score = (match / top) if top else 0.0
            out.append(EntityHit(entity=entity, entity_type=kind, score=score))
        return out

    def search(
        self, query: str, *, intent: Intent = Intent.GENERIC, limit: int = 20
    ) -> list[EntityHit]:
        q = query.strip()
        if not q:
            return []
        hits = [
            *self._search_collection(
                self._entities_coll, self._ENTITY_QUERY_BY, self._creators_by_id,
                EntityType.CREATOR, q, limit,
            ),
            *self._search_collection(
                self._pubs_coll, self._PUB_QUERY_BY, self._pubs_by_id,
                EntityType.PUBLICATION, q, limit,
            ),
        ]
        boosted = EntitySearchIndex._INTENT_BOOST.get(intent)
        if boosted is not None:
            hits = [
                EntityHit(h.entity, h.entity_type,
                          h.score * EntitySearchIndex.INTENT_MULTIPLIER
                          if h.entity_type == boosted else h.score)
                for h in hits
            ]
        hits.sort(key=lambda h: h.score, reverse=True)
        return hits[:limit]

    def related(self, entity_id: str, *, limit: int = 6):
        """Vector-based related entities are deferred to a later increment; the
        caller falls back to shared-topic overlap. Present for interface parity."""
        return []
