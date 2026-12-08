"""Semantic entity search + embedding-based related(), exercised with a fake
embedder (a real one would download the model — off in CI)."""

from app.entities import Creator, EntityGraph, EntityType, Publication
from app.entity_index import EntitySearchIndex
from app.intent import Intent


class TopicEmbedder:
    """Deterministic stand-in for model2vec: text near a topic → that topic's axis.
    'ai'-ish text and an 'ai'-ish query embed to the same vector (cosine 1)."""

    def _vec(self, text):
        t = text.lower()
        if any(w in t for w in ("ai", "machine", "neural", "learning")):
            return [1.0, 0.0, 0.0]
        if any(w in t for w in ("cook", "recipe", "kitchen")):
            return [0.0, 1.0, 0.0]
        return [0.0, 0.0, 1.0]

    def embed(self, texts):
        return [self._vec(t) for t in texts]


def _graph():
    g = EntityGraph()
    g.add_creator(Creator(id="dr-vision", name="Dr Vision", description="deep neural networks"))
    g.add_creator(Creator(id="prof-tensor", name="Prof Tensor", description="ai research and models"))
    g.add_creator(Creator(id="chef-lin", name="Chef Lin", description="recipes and kitchen craft"))
    g.add_publication(Publication(id="vision.com", title="Vision Weekly", creator_id="dr-vision",
                                  creator_name="Dr Vision", domain="vision.com",
                                  description="neural networks"))
    return g


def _names(hits):
    return {(h.entity.name if h.entity_type == EntityType.CREATOR else h.entity.title) for h in hits}


def test_semantic_surfaces_entity_without_keyword_match():
    idx = EntitySearchIndex(_graph(), embedder=TopicEmbedder())
    # "machine learning" appears in NO entity's text → BM25 finds nothing; only
    # semantic similarity can surface the AI creators.
    hits = idx.search("machine learning", intent=Intent.CREATOR)
    names = _names(hits)
    assert "Dr Vision" in names and "Prof Tensor" in names
    assert "Chef Lin" not in names  # cooking is semantically far (below the floor)


def test_related_uses_embedding_similarity():
    idx = EntitySearchIndex(_graph(), embedder=TopicEmbedder())
    related = idx.related("dr-vision", limit=6)
    ids = [e.id for e in related]
    assert "prof-tensor" in ids  # same topic axis → similar
    assert "chef-lin" not in ids  # orthogonal → cosine 0, filtered
    assert all(e.entity_type == EntityType.CREATOR for e in related)  # same kind only


def test_related_empty_without_embedder():
    assert EntitySearchIndex(_graph()).related("dr-vision") == []  # BM25-only → no vectors


def test_bm25_still_works_alongside_semantic():
    idx = EntitySearchIndex(_graph(), embedder=TopicEmbedder())
    # a direct name match still resolves
    hits = idx.search("Chef Lin", intent=Intent.CREATOR)
    assert hits[0].entity.name == "Chef Lin"
