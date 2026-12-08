"""The vectorised cosine must be the *same* cosine.

`cosine_all` replaced `[cosine(q, v) for v in embeddings]` on both scoring paths.
That is only a performance change if the numbers are identical — faster ranking
that quietly reorders results is a regression wearing a performance badge. So
these compare against `cosine` itself rather than against expected constants.

Deliberately built on **non-normalized** vectors of varying magnitude. The real
embedder returns unit vectors and every fake in this suite returns unit vectors,
so a normalization bug in `unit_matrix` would be invisible to all of them — the
matrix product only equals the cosine once both sides are unit length.
"""

import math
import random

from app.embeddings import cosine, cosine_all, unit_matrix
from app.entities import Creator, EntityGraph, EntityType
from app.entity_index import EntitySearchIndex


def _vectors(n: int, dim: int, seed: int = 7) -> list[list[float]]:
    """Non-normalized vectors with magnitudes spread over two orders of magnitude."""
    rng = random.Random(seed)
    return [
        [rng.uniform(-1.0, 1.0) * rng.choice([0.01, 1.0, 100.0]) for _ in range(dim)]
        for _ in range(n)
    ]


# --- the primitive ------------------------------------------------------------


def test_cosine_all_matches_cosine_on_unnormalized_vectors():
    vectors = _vectors(64, 256)
    query = _vectors(1, 256, seed=99)[0]

    got = cosine_all(unit_matrix(vectors), query).tolist()
    expected = [cosine(query, v) for v in vectors]

    assert len(got) == len(expected)
    for g, e in zip(got, expected):
        assert math.isclose(g, e, abs_tol=1e-6), f"{g} != {e}"


def test_a_zero_row_scores_zero_rather_than_nan():
    """`cosine` guards `na == 0` explicitly; dividing by that norm would give NaN,
    which does not raise and does not compare — it silently corrupts a sort."""
    vectors = [[0.0, 0.0, 0.0], [1.0, 2.0, 3.0]]
    got = cosine_all(unit_matrix(vectors), [1.0, 0.0, 0.0]).tolist()

    assert got[0] == 0.0 and not math.isnan(got[0])
    assert math.isclose(got[1], cosine([1.0, 0.0, 0.0], vectors[1]), abs_tol=1e-6)


def test_a_zero_query_scores_zero_against_everything():
    got = cosine_all(unit_matrix(_vectors(4, 8)), [0.0] * 8).tolist()
    assert got == [0.0, 0.0, 0.0, 0.0]


def test_an_empty_corpus_is_an_empty_result_not_an_error():
    assert cosine_all(unit_matrix([]), [1.0, 2.0]).tolist() == []


def test_unit_matrix_rows_are_unit_length():
    m = unit_matrix(_vectors(16, 32))
    for row in m.tolist():
        assert math.isclose(math.sqrt(sum(x * x for x in row)), 1.0, abs_tol=1e-5)


# --- the callers --------------------------------------------------------------


class _SpreadEmbedder:
    """Deterministic and, unlike every other fake here, *not* unit length."""

    def _vec(self, text: str) -> list[float]:
        t = text.lower()
        scale = 1.0 + (len(t) % 7) * 10.0  # magnitude varies wildly between rows
        if "neural" in t or "ai" in t:
            return [1.0 * scale, 0.2 * scale, 0.0]
        if "recipe" in t or "kitchen" in t:
            return [0.1 * scale, 1.0 * scale, 0.0]
        return [0.0, 0.1 * scale, 1.0 * scale]

    def embed(self, texts: list[str]) -> list[list[float]]:
        return [self._vec(t) for t in texts]


def _graph() -> EntityGraph:
    g = EntityGraph()
    for cid, desc in [
        ("dr-vision", "deep neural networks"),
        ("prof-tensor", "ai research and models"),
        ("chef-lin", "recipes and kitchen craft"),
        ("baker-mo", "kitchen bread recipes"),
        ("poet-wren", "verse and letters"),
    ]:
        g.add_creator(Creator(id=cid, name=cid.replace("-", " ").title(), description=desc))
    return g


def test_related_ranks_as_the_reference_cosine_would():
    """`related()` is the hottest caller — once per returned hit — and the one
    whose ordering is most sensitive, since it ranks by similarity alone.

    Ordering is asserted only where the scores are actually separated. Entities
    with the *same* embedding direction and different magnitudes normalize to the
    same unit vector and therefore tie exactly; the two arithmetic paths reach
    that tie from opposite sides by one ULP (measured: 5.55e-17), so a stable
    sort can return them either way round. That order was always an artifact of
    float association, never a ranking decision, and asserting it would pin noise.
    """
    embedder = _SpreadEmbedder()
    index = EntitySearchIndex(_graph(), embedder=embedder)

    got = [e.id for e in index.related("dr-vision", limit=4)]

    entities = index._entities
    base = index._embeddings[index._pos["dr-vision"]]
    kind = entities[index._pos["dr-vision"]].entity_type
    reference = sorted(
        (
            (cosine(base, index._embeddings[j]), e)
            for j, e in enumerate(entities)
            if e.id != "dr-vision" and e.entity_type == kind
        ),
        key=lambda s: s[0],
        reverse=True,
    )
    expected = [(score, e.id) for score, e in reference[:4] if score > 0]

    assert len(got) == len(expected)
    # Same membership...
    assert set(got) == {eid for _, eid in expected}
    # ...and the same order wherever the reference itself separates two entities.
    by_id = dict((eid, score) for score, eid in expected)
    for earlier, later in zip(got, got[1:]):
        if abs(by_id[earlier] - by_id[later]) > 1e-12:
            assert by_id[earlier] > by_id[later], f"{earlier} outranked {later} wrongly"


def test_search_scores_match_the_reference_cosine():
    """The semantic leg of `search()`, compared against the loop it replaced."""
    embedder = _SpreadEmbedder()
    index = EntitySearchIndex(_graph(), embedder=embedder)

    query_vec = embedder.embed(["neural"])[0]
    got = cosine_all(index._matrix, query_vec).tolist()
    expected = [cosine(query_vec, v) for v in index._embeddings]

    for g, e in zip(got, expected):
        assert math.isclose(g, e, abs_tol=1e-6)
    # And the leg is actually live — otherwise this compares two empty lists.
    assert len(got) == len(index._entities) > 0
    assert any(abs(v) > 0.01 for v in got)


def test_creators_and_publications_do_not_mix_in_related():
    """The kind filter has to survive the rewrite — it moved from a loop `continue`
    into a comprehension, which is exactly where a predicate gets dropped."""
    g = _graph()
    from app.entities import Publication

    g.add_publication(
        Publication(
            id="vision.com",
            title="Vision Weekly",
            creator_id="dr-vision",
            creator_name="Dr Vision",
            domain="vision.com",
            description="neural networks",
        )
    )
    index = EntitySearchIndex(g, embedder=_SpreadEmbedder())

    related = index.related("dr-vision", limit=10)
    assert related, "expected some related creators"
    assert all(e.entity_type == EntityType.CREATOR for e in related)
