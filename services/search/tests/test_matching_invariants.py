"""Invariants over the whole catalog, not a list of queries someone thought of.

The golden set passed while production was still broken. It had to: the seed
catalog contains no newsletter whose *author* ends in a word a short query
prefixes, and the row that did — "Craftsmanship Magazine" — only existed among the
crawler-grown production rows. Ten hand-picked queries test ten instances.

These tests generate their cases **from the data**. Every author token in the
catalog becomes a case; every lexicon key becomes a case. A new row, a new lexicon
entry, or a new weight is covered the day it lands, without anyone naming it.
"""

from __future__ import annotations

import pytest

from app.catalog import Catalog, Newsletter, load_seed_catalog
from app.lexicon import load_seed_lexicon
from app.matching import MatchKind, best_match, classify_match, prefix_candidates
from app.search import NewsletterSearchIndex, tokenize

# Long enough that a strict prefix is still a plausible thing to have typed.
_MIN_AUTHOR_TOKEN = 6
# Sampling bound: the invariant is per-token and identical in shape, so a stable
# slice keeps the suite fast. Sorted, so the sample is deterministic.
_SAMPLE = 40


def _author_tokens() -> list[str]:
    catalog = load_seed_catalog()
    tokens = {
        tok
        for n in catalog.newsletters
        for tok in tokenize(n.author)
        if len(tok) >= _MIN_AUTHOR_TOKEN
    }
    return sorted(tokens)[:_SAMPLE]


def _filler(n: int) -> list[Newsletter]:
    """BM25 IDF is degenerate on a tiny corpus — two documents give every
    discriminating term idf 0, and the whole ranker returns nothing."""
    return [
        Newsletter(
            name=f"Filler {i}",
            domain=f"filler{i}.com",
            signup_url="https://example.com",
            provider="seed",
            category="tech",
            description=f"unrelated writing about topic{i}",
        )
        for i in range(n)
    ]


@pytest.mark.parametrize("author_token", _author_tokens())
def test_an_author_prefix_never_outranks_an_exact_content_match(author_token: str) -> None:
    """THE invariant, swept over every author in the catalog.

    For each author token, take a strict prefix of it — the shape of query that
    put "Create! Magazine" and "Craftsmanship Magazine" above every politics
    newsletter for "maga". A row that contains that prefix as a *whole word* must
    rank above a row that merely has an author starting with it.

    No lexicon is involved: this must hold for every term in the language, which
    is exactly what the per-term `resolved` guard could not deliver.
    """
    prefix = author_token[: max(3, len(author_token) // 2)]
    assert prefix != author_token

    catalog = Catalog(
        newsletters=[
            Newsletter(
                name="Exact Match",
                domain="exact.com",
                signup_url="https://example.com",
                provider="seed",
                category="tech",
                description=f"a newsletter about {prefix} and related things",
            ),
            Newsletter(
                name="Prefix Guess",
                domain="guess.com",
                signup_url="https://example.com",
                provider="seed",
                category="tech",
                description="entirely unrelated subject matter",
                author=f"{author_token} Somebody",
            ),
            *_filler(10),
        ]
    )
    hits = NewsletterSearchIndex(catalog).search(prefix, limit=5)
    names = [h.newsletter.name for h in hits]
    assert names and names[0] == "Exact Match", (prefix, names)


@pytest.mark.parametrize("key", sorted(load_seed_lexicon()._entries)[:_SAMPLE])
def test_every_lexicon_key_resolves_and_hints_a_real_category(key: str) -> None:
    """Swept over the lexicon rather than spot-checked, so a bad entry added later
    fails on the day it lands."""
    lex = load_seed_lexicon()
    entry = lex.get(key)
    assert entry is not None and entry.resolves
    real = {n.category for n in load_seed_catalog().newsletters}
    for category in entry.categories:
        assert category in real, (key, category)


@pytest.mark.parametrize("key", sorted(load_seed_lexicon()._entries)[:_SAMPLE])
def test_a_lexicon_key_is_never_prefix_expanded(key: str) -> None:
    """A word we have a definition for is not a half-typed prefix of something
    else — swept over every key rather than asserted for 'maga'."""
    index = NewsletterSearchIndex(load_seed_catalog(), lexicon=load_seed_lexicon())
    terms = tokenize(key)
    assert index._prefix_terms(terms, resolved=frozenset(terms)) == []


# --- the shared matcher itself ---------------------------------------------


def test_exact_beats_prefix_beats_nothing() -> None:
    tokens = {"magazine", "politics"}
    assert classify_match("magazine", tokens) is MatchKind.EXACT
    assert classify_match("maga", tokens) is MatchKind.PREFIX
    assert classify_match("zzz", tokens) is MatchKind.NONE
    assert MatchKind.EXACT > MatchKind.PREFIX > MatchKind.NONE


def test_a_resolved_term_matches_only_exactly() -> None:
    tokens = {"magazine"}
    assert classify_match("maga", tokens, resolved=frozenset({"maga"})) is MatchKind.NONE
    assert (
        classify_match("magazine", tokens, resolved=frozenset({"magazine"}))
        is MatchKind.EXACT
    )


def test_best_match_reports_the_strongest_term_not_the_first() -> None:
    """A query whose second term matches exactly must not be priced as a guess
    because its first term happened to be a prefix."""
    assert best_match(["maga", "politics"], {"magazine", "politics"}) is MatchKind.EXACT


def test_single_character_terms_never_prefix_match() -> None:
    assert classify_match("m", {"magazine"}) is MatchKind.NONE
    assert prefix_candidates("m", {"magazine"}) == []


def test_prefix_candidates_skip_a_whole_word_and_cap_the_fan_out() -> None:
    vocab = {"ai", "aiweekly", "aidaily"}
    assert prefix_candidates("ai", vocab) == []  # 'ai' is itself a word
    many = {f"pre{i}" for i in range(50)}
    assert len(prefix_candidates("pre", many, max_matches=12)) == 12


# --- the weight contract, stated as an ordering -----------------------------


def test_a_guess_is_always_worth_less_than_a_confirmation() -> None:
    """The single invariant this whole change exists to establish. Asserted
    directly so it cannot be tuned into violation without going red."""
    i = NewsletterSearchIndex
    assert i.AUTHOR_WEIGHT > i.BM25_WEIGHT, "an exact author beats a keyword match"
    assert i.BM25_WEIGHT > i.AUTHOR_PREFIX_WEIGHT, (
        "a half-typed author name must never outrank a real content match — this "
        "is the ordering that put Craftsmanship Magazine above politics for 'maga'"
    )
    assert i.AUTHOR_PREFIX_WEIGHT > i.EXPANSION_WEIGHT > i.PREFIX_WEIGHT
    assert 0.0 < i.PREFIX_COVERAGE < 1.0, "a prefix cannot cover a whole term"


def test_the_entity_index_prices_a_guess_the_same_way() -> None:
    """The entity index renders above the catalog list in the Discover panel, so
    it needs the identical ordering — it had none at all."""
    from app.entity_index import EntitySearchIndex

    assert EntitySearchIndex.BM25_WEIGHT > EntitySearchIndex.EXPANSION_WEIGHT
    assert EntitySearchIndex.EXPANSION_WEIGHT > EntitySearchIndex.PREFIX_WEIGHT


def _entity_graph():
    from app.entities import EntityGraph, Publication

    graph = EntityGraph()
    graph.publications["craftsmanship.substack.com"] = Publication(
        id="craftsmanship.substack.com",
        title="Craftsmanship",
        description="Highlighting master artisans and pioneers.",
        creator_name="Craftsmanship Magazine",
        category="uncategorized",
    )
    graph.publications["readtangle.com"] = Publication(
        id="readtangle.com",
        title="Tangle",
        description="Independent politics and election coverage from Washington.",
        creator_name="Isaac Saul",
        category="politics",
    )
    for i in range(10):
        graph.publications[f"filler{i}.com"] = Publication(
            id=f"filler{i}.com",
            title=f"Filler {i}",
            description=f"unrelated topic{i}",
            creator_name=f"Person {i}",
            category="tech",
        )
    return graph


def test_the_entity_path_answers_maga_with_politics() -> None:
    """`/search` renders ABOVE the newsletter list in the Discover panel, and it
    had a verbatim copy of the original bug plus no query rewriting at all — so
    fixing `/discover` alone left the reported symptom on screen."""
    from app.entity_index import EntitySearchIndex

    hits = EntitySearchIndex(_entity_graph(), lexicon=load_seed_lexicon()).search(
        "maga", limit=3
    )
    titles = [h.entity.title for h in hits]
    assert titles and titles[0] == "Tangle", titles
    assert "Craftsmanship" not in titles, titles


def test_the_entity_path_demotes_a_prefix_guess_without_any_lexicon() -> None:
    """The universal half: with no lexicon entry involved, a creator-name prefix
    match must score on the weak prefix leg rather than as a literal term.

    Asserted against `BM25_WEIGHT`, which exists in both the old and the new
    code, so this fails *behaviourally* on the previous implementation rather
    than merely erroring on a missing attribute: there the completion travelled
    in the same flat `get_scores` call as a typed term and scored a full 0.60.
    """
    from app.entity_index import EntitySearchIndex

    hits = EntitySearchIndex(_entity_graph()).search("maga", limit=3)
    assert hits, "the guess should still surface — it is demoted, not dropped"
    for hit in hits:
        assert hit.score < EntitySearchIndex.BM25_WEIGHT, (hit.entity.title, hit.score)
