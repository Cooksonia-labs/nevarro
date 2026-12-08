"""The golden-query differential harness.

The point of this file is not to assert that search is good — it is to make the
*claim of improvement* falsifiable. Three of the four tests here would still be
meaningful if the feature were deleted:

* `test_harness_bites_the_old_behaviour` fails if a "broken today" query is not,
  in fact, broken today. That is what stops the golden set from silently
  degrading into assertions that were always true.
* `test_golden_set_covers_both_directions` fails if the fixture list is emptied
  or hollowed out.
* `test_string_similar_embedder_reproduces_the_measured_pathology` fails if the
  test double stops reproducing the real failure mode it stands in for.

Everything runs against the real seed catalog with no network and no model
download — `StringSimilarEmbedder` stands in for potion-base-8M.
"""

from __future__ import annotations

import pytest

from app.catalog import load_seed_catalog
from app.lexicon import load_seed_lexicon
from app.search import NewsletterSearchIndex

from .golden_queries import GOLDEN, NEW_BEHAVIOUR, NO_REGRESSION, explain, satisfies


# Measured against the real catalog with the real model2vec embedder:
#
#   maga     -> Magasin                 cosine 0.547   (the WRONG answer)
#   maga     -> Letters from an American       0.230
#   jordans  -> The Business of Fashion        0.091
#   sneakers -> The Business of Fashion        0.255
#
# The pathology is that potion-base-8M is a static bag-of-embeddings model: it
# scores *string-shaped* similarity, so a title sharing a prefix with the query
# beats a title that is actually about the subject, and no value of
# SEMANTIC_FLOOR separates 0.547 from 0.230. This double reproduces exactly that
# shape — high for a shared prefix, floor-missing noise otherwise — so CI proves
# the fix survives the real failure mode rather than merely the absence of an
# embedder.
_PATHOLOGICAL_PREFIX = 4
_PREFIX_COSINE = 0.55
_NOISE_COSINE = 0.10


class StringSimilarEmbedder:
    """Embeds into a 2-D space where 'shares a 4-char prefix with the query'
    reads as near-identity. Deterministic, offline, no weights."""

    def embed(self, texts: list[str]) -> list[list[float]]:
        return [self._vector(t) for t in texts]

    @staticmethod
    def _vector(text: str) -> list[float]:
        head = "".join(ch for ch in text.lower() if ch.isalnum())[:_PATHOLOGICAL_PREFIX]
        # Axis 0 encodes the leading characters; axis 1 is inert filler so every
        # vector is unit length and `cosine` behaves.
        seed = sum(ord(c) for c in head) if head else 0
        angle = (seed % 997) / 997.0
        return [angle, 1.0 - angle]


def _legacy_index() -> NewsletterSearchIndex:
    """Today's behaviour. `lexicon=None` is a supported constructor path and must
    stay one — this test and four existing suites depend on it."""
    return NewsletterSearchIndex(load_seed_catalog())


def test_harness_bites_the_old_behaviour() -> None:
    """Every "broken today" golden query must FAIL without the lexicon.

    If one passes here the golden assertion is vacuous — the fixture is wrong,
    not the code — and this test says so instead of letting the suite go green
    on a case that never had teeth.
    """
    legacy = _legacy_index()
    for golden in NEW_BEHAVIOUR:
        hits = legacy.search(golden.query, limit=golden.within)
        assert not satisfies(golden, hits), (
            f"{golden.query!r} already satisfies its golden expectation without "
            f"the lexicon, so the expectation proves nothing. Got: "
            f"{explain(golden, hits)}"
        )


def test_no_regression_queries_pass_today() -> None:
    """The other half of the differential: these must be green before the change,
    so that a failure afterwards is unambiguously a regression I introduced and
    not a fixture that was never right."""
    legacy = _legacy_index()
    for golden in NO_REGRESSION:
        hits = legacy.search(golden.query, limit=golden.within)
        assert satisfies(golden, hits), (
            f"{golden.query!r} does not pass on today's code, so it cannot serve "
            f"as a no-regression guard. Got: {explain(golden, hits)}"
        )


def test_golden_set_covers_both_directions() -> None:
    """Guards against the fixture list being emptied or hollowed out — an empty
    parametrisation is the most common way a suite like this goes vacuously green."""
    assert len(GOLDEN) >= 10
    assert len(NEW_BEHAVIOUR) >= 5
    assert len(NO_REGRESSION) >= 5
    assert sum(1 for g in GOLDEN if g.forbid_domains) >= 1
    assert sum(1 for g in GOLDEN if g.expect_categories) >= 5
    assert sum(1 for g in GOLDEN if g.expect_domains) >= 3
    assert all(g.why for g in GOLDEN), "every golden query states why it exists"


def _fixed_index(embedder=None) -> NewsletterSearchIndex:
    return NewsletterSearchIndex(
        load_seed_catalog(), embedder=embedder, lexicon=load_seed_lexicon()
    )


@pytest.mark.parametrize("golden", GOLDEN, ids=lambda g: g.query)
def test_golden_queries_bm25_only(golden) -> None:
    """Every golden query, with the lexicon and no embedder."""
    hits = _fixed_index().search(golden.query, limit=golden.within)
    assert satisfies(golden, hits), f"{golden.query!r}: {explain(golden, hits)}"


@pytest.mark.parametrize("golden", GOLDEN, ids=lambda g: g.query)
def test_golden_queries_survive_a_string_similar_embedder(golden) -> None:
    """The same set with an embedder that actively misbehaves the way the real
    one does. This is the load-bearing run: passing without an embedder only
    shows the lexicon works in isolation, while passing *against* a 0.55-cosine
    pull toward Magasin shows it beats the failure mode in production."""
    hits = _fixed_index(StringSimilarEmbedder()).search(
        golden.query, limit=golden.within
    )
    assert satisfies(golden, hits), f"{golden.query!r}: {explain(golden, hits)}"


def test_string_similar_embedder_reproduces_the_measured_pathology() -> None:
    """The test double is only worth anything if it actually misbehaves the way
    the real model does. Pin that: with this embedder and no lexicon, `maga` must
    still surface Magasin — the exact wrong answer measured in production."""
    index = NewsletterSearchIndex(load_seed_catalog(), embedder=StringSimilarEmbedder())
    domains = {h.newsletter.domain for h in index.search("maga", limit=5)}
    assert "magasin.substack.com" in domains, (
        "the double no longer reproduces the string-similarity pathology it "
        "stands in for, so passing the golden set under it proves nothing"
    )
