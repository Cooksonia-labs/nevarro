"""Query rewriting — the layer that turns what was typed into what to search."""

from __future__ import annotations

from app.lexicon import LexiconEntry, build_lexicon, load_seed_lexicon, negative_entry
from app.rewrite import rewrite_query


def test_maga_resolves_to_politics() -> None:
    rw = rewrite_query("maga", load_seed_lexicon())
    assert rw.terms == ("maga",)
    assert "trump" in rw.expansion_terms
    assert "politics" in rw.expansion_terms
    assert rw.category_hints == ("politics", "news")
    assert rw.matched_keys == ("maga",)
    assert rw.lexicon_tokens == frozenset({"maga"})


def test_jordans_resolves_to_fashion() -> None:
    rw = rewrite_query("jordans", load_seed_lexicon())
    assert "sneakers" in rw.expansion_terms
    assert "fashion" in rw.expansion_terms
    assert rw.category_hints == ("fashion",)


def test_the_semantic_text_carries_the_expansion() -> None:
    """The single most important consequence of a lexicon hit: the embedder sees
    the expanded text, not the bare query. 'maga' alone embeds next to Magasin
    at cosine 0.547 and nowhere near politics."""
    rw = rewrite_query("maga", load_seed_lexicon())
    assert rw.semantic_text.startswith("maga ")
    assert "politics" in rw.semantic_text
    assert "trump" in rw.semantic_text


def test_make_america_great_again_is_not_region_filtered() -> None:
    """THE region trap. `extract_region(tokenize("make america great again"))`
    returns ("United States", [...]) — it eats 'america' and silently filters
    every result to the US shelf. Any implementation that runs region extraction
    before the lexicon fails this test."""
    rw = rewrite_query("make america great again", load_seed_lexicon())
    assert rw.region is None
    assert rw.matched_keys == ("make america great again",)
    assert "politics" in rw.expansion_terms


def test_a_lexicon_phrase_does_not_demand_multiword_coverage() -> None:
    """Coverage terms exclude lexicon-claimed tokens. Otherwise a four-token
    phrase requires four-term BM25 coverage and the 0.25 + 0.75*coverage
    multiplier in the ranker crushes every candidate."""
    rw = rewrite_query("make america great again", load_seed_lexicon())
    assert rw.coverage_terms == ()


def test_region_still_works_alongside_a_lexicon_hit() -> None:
    """The lexicon claims its own tokens and leaves the rest to the region
    rules, so a genuine region word is still a facet."""
    rw = rewrite_query("canadian jordans", load_seed_lexicon())
    assert rw.region == "Canada"
    assert rw.terms == ("jordans",)
    assert "sneakers" in rw.expansion_terms


def test_filler_is_still_stripped() -> None:
    rw = rewrite_query("best maga newsletters", load_seed_lexicon())
    assert rw.terms == ("maga",)
    assert rw.matched_keys == ("maga",)


def test_region_and_filler_only_query_is_a_browse() -> None:
    rw = rewrite_query("popular canadian newsletters", load_seed_lexicon())
    assert rw.region == "Canada"
    assert rw.is_browse is True


def test_term_order_is_preserved_so_the_last_token_is_the_one_being_typed() -> None:
    """Prefix expansion keys off `terms[-1]`. Masking must not reorder, or the
    ranker guesses completions for the wrong word."""
    rw = rewrite_query("maga fin", load_seed_lexicon())
    assert rw.terms == ("maga", "fin")
    assert rw.terms[-1] == "fin"


def test_expansion_never_duplicates_a_literal_term() -> None:
    """'sneakers' is both a query someone types and a term other entries expand
    to. It must not be double-counted on two legs."""
    rw = rewrite_query("sneakers", load_seed_lexicon())
    assert "sneakers" in rw.terms
    assert "sneakers" not in rw.expansion_terms


def test_a_negative_entry_registers_without_claiming_anything() -> None:
    """A negative entry means we looked and found nothing. It must appear in
    matched_keys (so the interpreter is not asked twice) while leaving prefix
    expansion and coverage untouched — string similarity is all that is left."""
    lex = build_lexicon([negative_entry("winston jones")])
    rw = rewrite_query("winston jones", lex)
    assert rw.matched_keys == ("winston jones",)
    assert rw.expansion_terms == ()
    assert rw.category_hints == ()
    assert rw.lexicon_tokens == frozenset()
    assert rw.coverage_terms == ("winston", "jones")


def test_multi_token_expansion_terms_are_tokenized() -> None:
    lex = build_lexicon([LexiconEntry(key="f1x", terms=("grand prix",))])
    rw = rewrite_query("f1x", lex)
    assert rw.expansion_terms == ("grand", "prix")


# --- parity with the previous behaviour ------------------------------------
#
# These pin that `lexicon=None` is a faithful reproduction of what shipped, which
# is the assumption the golden harness's differential rests on.


def test_without_a_lexicon_a_plain_query_is_unchanged() -> None:
    rw = rewrite_query("react")
    assert rw.terms == ("react",)
    assert rw.expansion_terms == ()
    assert rw.category_hints == ()
    assert rw.matched_keys == ()
    assert rw.region is None
    assert rw.semantic_text == "react"


def test_without_a_lexicon_region_and_filler_behave_as_before() -> None:
    rw = rewrite_query("popular canadian newsletters")
    assert rw.region == "Canada"
    assert rw.terms == ()
    assert rw.is_browse is True


def test_semantic_text_is_the_raw_query_when_nothing_was_stripped() -> None:
    """The old ranker embedded the raw query unless region/filler words were
    removed. Preserved bit-for-bit so existing semantic results do not shift."""
    assert rewrite_query("machine learning").semantic_text == "machine learning"
    # Something WAS stripped, so the stripped form is embedded instead.
    assert rewrite_query("canadian tech").semantic_text == "tech"


def test_empty_query_is_inert() -> None:
    rw = rewrite_query("", load_seed_lexicon())
    assert rw.terms == ()
    assert rw.expansion_terms == ()
    assert rw.is_browse is True
