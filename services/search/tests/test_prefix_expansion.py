"""Prefix expansion — the direct cause of "maga" returning Magazine and Magasin.

The old rule expanded every term of every query into every vocabulary token
sharing its prefix, and fed the flat list to `BM25Okapi.get_scores`, which sums
per-term scores with no weighting. A completion nobody typed therefore scored
exactly as hard as the typed word.
"""

from __future__ import annotations

from app.catalog import Catalog, Newsletter
from app.lexicon import LexiconEntry, build_lexicon, load_seed_lexicon
from app.matching import MatchKind
from app.search import NewsletterSearchIndex


def _seed_index(**kwargs) -> NewsletterSearchIndex:
    from app.catalog import load_seed_catalog

    return NewsletterSearchIndex(load_seed_catalog(), **kwargs)


def _newsletter(name: str, description: str, category: str = "tech") -> Newsletter:
    return Newsletter(
        name=name,
        domain=f"{name.lower().replace(' ', '')}.com",
        signup_url="https://example.com",
        provider="seed",
        category=category,
        description=description,
    )


def test_a_half_typed_word_still_expands() -> None:
    """Search-as-you-type is the reason prefix expansion exists. 'fin' is not a
    vocabulary word, so it must still reach finance titles — this is the case
    that stops the fix from simply deleting the feature."""
    matches = _seed_index()._prefix_terms(["fin"])
    assert matches
    assert "finance" in matches or "financial" in matches


def test_a_whole_word_does_not_expand() -> None:
    """'ai' is a word, not a half-typed 'aiweekly'. Expanding it let a title
    that merely shares a prefix score as hard as an exact match."""
    index = _seed_index()
    assert "ai" in index._vocab
    assert index._prefix_terms(["ai"]) == []
    assert index._prefix_terms(["react"]) == []


def test_only_the_last_term_expands() -> None:
    """Every earlier term had a space typed after it, so it is finished by
    construction. Expanding them multiplied the noise by the term count."""
    index = _seed_index()
    assert index._prefix_terms(["fin"])
    # 'fin' is no longer last, and 'tech' is a whole word → nothing expands.
    assert index._prefix_terms(["fin", "tech"]) == []


def test_a_lexicon_resolved_term_does_not_expand() -> None:
    """THE 'maga' rule. 'maga' is not in the vocabulary, so rules 1 and 2 alone
    still expand it to 'magasin'/'magazine'. Understanding the word is what
    stops the guess."""
    index = _seed_index()
    assert index._prefix_terms(["maga"])  # without the lexicon, it expands
    assert any(m.startswith("maga") for m in index._prefix_terms(["maga"]))
    assert index._prefix_terms(["maga"], resolved=frozenset({"maga"})) == []


def test_single_character_terms_never_expand() -> None:
    assert _seed_index()._prefix_terms(["a"]) == []


# --- the author matcher has its OWN prefix rule ----------------------------
#
# Fixing `_expand_terms` alone left this leak open one level down. These two rows
# are copied from the live catalog, where they led the results for "maga" while
# the politics newsletters ranked beneath them: `_author_match` prefix-matched
# "maga" against the author tokens "magazine", and AUTHOR_WEIGHT (0.8) is the
# largest single weight in the ranker.

_LIVE_MAGAZINE_ROWS = (
    ("Create! Magazine", "createmagazine.substack.com", "Create! Magazine", "business"),
    ("Craftsmanship", "craftsmanship.substack.com", "Craftsmanship Magazine", "uncategorized"),
)


def _live_catalog() -> Catalog:
    from app.catalog import load_seed_catalog

    catalog = load_seed_catalog()
    for name, domain, author, category in _LIVE_MAGAZINE_ROWS:
        catalog.newsletters.append(
            Newsletter(
                name=name,
                domain=domain,
                signup_url="https://example.com",
                provider="substack",
                category=category,
                description="An independent magazine about art and craft.",
                author=author,
                subscribers=50_000,
            )
        )
    return catalog


def test_a_resolved_term_does_not_prefix_match_an_author() -> None:
    """'maga' must not match the author 'Craftsmanship Magazine'.

    The narrowing rule. Note it is no longer what carries the fix — the weighting
    below does — so this only pins that a term we have a definition for is not
    treated as a half-typed prefix of something else.
    """
    index = NewsletterSearchIndex(_live_catalog(), lexicon=load_seed_lexicon())
    last = len(index._author_tokens) - 1
    assert index._author_match(last, ["maga"], resolved=frozenset({"maga"})) is MatchKind.NONE
    # Unresolved it still matches — search-as-you-type is unchanged — but as a
    # PREFIX, which is priced well below an exact author match.
    assert index._author_match(last, ["maga"]) is MatchKind.PREFIX


def test_maga_does_not_surface_magazines_by_their_author_name() -> None:
    """The production bug, end to end, on the real rows that exhibited it."""
    hits = NewsletterSearchIndex(_live_catalog(), lexicon=load_seed_lexicon()).search(
        "maga", limit=5
    )
    names = [h.newsletter.name for h in hits]
    assert "Create! Magazine" not in names, names
    assert "Craftsmanship" not in names, names
    assert all(h.newsletter.category in ("politics", "news") for h in hits), names


def test_an_exact_author_match_still_wins_for_a_resolved_term() -> None:
    """Only the *prefix* guess is dropped. A newsletter genuinely written by
    someone called 'Maga' must still rank on the author bonus."""
    catalog = _padded(
        _newsletter("Some Title", "unrelated words here"),
    )
    catalog.newsletters[0] = Newsletter(
        name="Some Title",
        domain="sometitle.com",
        signup_url="https://example.com",
        provider="seed",
        category="tech",
        description="unrelated words here",
        author="Maga Rossi",
    )
    hits = NewsletterSearchIndex(catalog, lexicon=load_seed_lexicon()).search("maga", limit=3)
    assert hits[0].newsletter.name == "Some Title"


def test_expansion_is_capped() -> None:
    index = _seed_index()
    assert len(index._prefix_terms(["a" * 0 + "s"])) <= index.PREFIX_MAX_MATCHES
    assert len(index._prefix_terms(["co"])) <= index.PREFIX_MAX_MATCHES


def test_maga_no_longer_returns_things_that_merely_start_with_maga() -> None:
    """The reported bug, at the level of the whole ranker."""
    index = _seed_index(lexicon=load_seed_lexicon())
    domains = {h.newsletter.domain for h in index.search("maga", limit=5)}
    assert "magasin.substack.com" not in domains
    assert "quantamagazine.org" not in domains
    assert "dezeen.com" not in domains


# --- the weight contract ---------------------------------------------------


def test_signal_weights_are_strictly_ordered() -> None:
    """AUTHOR > BM25 > EXPANSION > PREFIX is the contract behind "expansion
    re-ranks, never buries". Asserted directly so it cannot be tuned into
    violation without going red."""
    i = NewsletterSearchIndex
    assert i.AUTHOR_WEIGHT > i.BM25_WEIGHT > i.EXPANSION_WEIGHT > i.PREFIX_WEIGHT
    assert i.CATEGORY_HINT_WEIGHT < i.EXPANSION_WEIGHT


def _padded(*rows: Newsletter) -> Catalog:
    """The rows under test plus filler.

    BM25 IDF is degenerate on a tiny corpus — with two documents, a term in
    exactly one of them scores `log(1.5) - log(1.5)` = 0, so *everything*
    returns nothing and a test can pass for entirely the wrong reason. The
    filler gives the term frequencies somewhere to vary.
    """
    filler = [
        _newsletter(f"Filler {i}", f"unrelated writing about topic{i}")
        for i in range(10)
    ]
    return Catalog(newsletters=[*rows, *filler])


def test_a_literal_match_outranks_a_perfect_expansion_match() -> None:
    """One row literally contains the query word; the other is a perfect match
    for everything the lexicon expanded it to. The weights decide, and the
    literal must win — that is the whole contract of EXPANSION_WEIGHT < BM25."""
    catalog = _padded(
        _newsletter("Literal", "all about jordans"),
        _newsletter("Expanded", "sneakers shoes streetwear footwear fashion style"),
    )
    lexicon = build_lexicon(
        [
            LexiconEntry(
                key="jordans",
                terms=("sneakers", "shoes", "streetwear", "footwear", "fashion", "style"),
            )
        ]
    )
    hits = NewsletterSearchIndex(catalog, lexicon=lexicon).search("jordans", limit=5)
    names = [h.newsletter.name for h in hits]
    assert names[:2] == ["Literal", "Expanded"], names


def test_an_author_match_outranks_an_expansion_match() -> None:
    """'jordan' the writer must beat 'jordans' the shoes. The seed lexicon has a
    fashion entry one character away from a real author in the catalog."""
    hits = _seed_index(lexicon=load_seed_lexicon()).search("jordan", limit=3)
    assert hits[0].newsletter.domain == "chinatalk.media"


def test_a_category_hint_cannot_admit_a_row_on_its_own() -> None:
    """The hint is a nudge on rows that already qualified. If it could admit,
    'maga' would return every politics newsletter whether or not it related.

    Deliberately not asserted as "returns nothing" — that would also pass if the
    ranker were broken. One row genuinely matches the expansion term and must
    come back; the row that carries only the hinted category must not."""
    catalog = _padded(
        _newsletter("Unrelated Politics", "beekeeping tips", category="politics"),
        _newsletter("Real Match", "qqqq analysis", category="tech"),
    )
    lexicon = build_lexicon(
        [LexiconEntry(key="zzz", terms=("qqqq",), categories=("politics",))]
    )
    hits = NewsletterSearchIndex(catalog, lexicon=lexicon).search("zzz", limit=5)
    names = [h.newsletter.name for h in hits]
    assert names == ["Real Match"], names
