"""Semantic-ranking tests using a deterministic fake embedder (no model download).

The fake maps text to a topic vector by matching any of a topic's synonyms, so
two texts about the same topic embed identically even with no shared token —
which is exactly what lets semantic search surface a keyword-less match.
"""

from app.catalog import Catalog, Newsletter
from app.search import NewsletterSearchIndex

# topic -> synonyms that map a text onto that topic's axis
_TOPICS = {
    "ai": ("ai", "intelligence", "learning", "ml", "neural"),
    "finance": ("finance", "markets", "money", "investing"),
    "food": ("food", "cooking", "recipes", "kitchen"),
}
_AXIS = {topic: i for i, topic in enumerate(_TOPICS)}


class FakeEmbedder:
    def embed(self, texts):
        out = []
        for text in texts:
            low = text.lower()
            vec = [0.0] * len(_TOPICS)
            for topic, syns in _TOPICS.items():
                if any(s in low for s in syns):
                    vec[_AXIS[topic]] = 1.0
            # Normalize (fall back to a neutral vector when no topic matched).
            norm = sum(v * v for v in vec) ** 0.5
            out.append([v / norm for v in vec] if norm else [0.0] * len(_TOPICS))
        return out


def _nl(name, domain, desc, pagerank=0.0):
    return Newsletter(
        name=name,
        domain=domain,
        signup_url=f"https://{domain}/",
        provider="custom",
        category="x",
        description=desc,
        pagerank=pagerank,
    )


def test_semantic_surfaces_keywordless_match():
    # "neural nets weekly" shares no token with the query "machine intelligence",
    # but both are AI-topic → semantic search should surface it.
    catalog = Catalog(
        newsletters=[
            _nl("Neural Nets Weekly", "nn.example", "deep neural learning digest"),
            _nl("Pasta Times", "pasta.example", "cooking recipes and kitchen tips"),
        ]
    )
    index = NewsletterSearchIndex(catalog, embedder=FakeEmbedder())
    hits = index.search("machine intelligence")
    names = [h.newsletter.name for h in hits]
    assert "Neural Nets Weekly" in names
    assert "Pasta Times" not in names  # different topic, below the floor


def test_without_embedder_keywordless_match_is_missed():
    # Same query, no embedder → pure BM25 finds nothing (no shared token).
    catalog = Catalog(
        newsletters=[_nl("Neural Nets Weekly", "nn.example", "deep neural learning digest")]
    )
    index = NewsletterSearchIndex(catalog)  # no embedder
    assert index.search("machine intelligence") == []


def test_semantic_blend_still_respects_keywords():
    """A keyword match outranks a purely-semantic one, and a NAME match leads.

    This test previously asserted `top == "Money Markets"` on a two-document
    fixture, and that expectation was the search bug written down. Read where
    the literal token actually lives:

      * "Finance Daily" carries "finance" in its NAME
      * "Money Markets" carries it only in its DESCRIPTION

    so the old assertion required a description match to outrank a name match —
    which is exactly what `search_text` being a flat concatenation produced, and
    what `NAME_WEIGHT` now fixes. (The old comment called Money Markets "the one
    literally containing finance"; both do, which is how the expectation came to
    be written backwards.)

    The invariant in the name was also never constructed: neither document was
    keyword-LESS, so nothing here was "purely semantic". Capital Notes supplies
    that case — same topic axis, no shared token — so the rule the title claims
    is now actually tested.
    """
    catalog = Catalog(
        newsletters=[
            _nl("Finance Daily", "fd.example", "markets and investing news"),
            _nl("Money Markets", "mm.example", "finance and money coverage"),
            # No "finance" token anywhere; "money"/"investing" put it on the
            # finance axis, so it qualifies on semantic similarity alone.
            _nl("Capital Notes", "cn.example", "money and investing coverage"),
        ]
    )
    index = NewsletterSearchIndex(catalog, embedder=FakeEmbedder())
    hits = index.search("finance")
    names = [h.newsletter.name for h in hits]
    assert names, "query returned nothing"

    # The stated invariant: both keyword matches beat the purely-semantic one.
    assert "Capital Notes" in names, "purely-semantic match should still qualify"
    assert names.index("Finance Daily") < names.index("Capital Notes")
    assert names.index("Money Markets") < names.index("Capital Notes")

    # And the fix: the publication actually NAMED by the query leads.
    assert names[0] == "Finance Daily"


def test_existing_bm25_only_path_unchanged():
    # No embedder: behaves as BM25 + authority (regression guard).
    # Three docs so "react" (in one) has a positive BM25 IDF — a 2-doc corpus
    # zeroes the IDF of a term present in exactly half the documents.
    catalog = Catalog(
        newsletters=[
            _nl("React Weekly", "react.example", "react javascript news"),
            _nl("Vue Weekly", "vue.example", "vue javascript news"),
            _nl("Pasta Times", "pasta.example", "cooking recipes"),
        ]
    )
    index = NewsletterSearchIndex(catalog)
    hits = index.search("react")
    assert hits[0].newsletter.name == "React Weekly"
