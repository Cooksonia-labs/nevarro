"""The query lexicon: loading, validation, and phrase matching."""

from __future__ import annotations

import json

import pytest

from app.catalog import load_seed_catalog
from app.intent import Intent, classify_intent, topic_hints
from app.lexicon import (
    Lexicon,
    LexiconEntry,
    build_lexicon,
    entry_from_dict,
    load_seed_lexicon,
    negative_entry,
    normalize_key,
)


def test_seed_loads_and_is_not_empty() -> None:
    lex = load_seed_lexicon()
    assert len(lex) >= 20
    assert lex.get("maga") is not None
    assert lex.get("jordans") is not None


def test_seed_keys_are_normalized_and_unique() -> None:
    lex = load_seed_lexicon()
    keys = [e.key for e in lex.entries()]
    assert len(keys) == len(set(keys))
    for key in keys:
        assert key == normalize_key(key)
        assert 1 <= len(key.split()) <= 4


def test_no_seed_key_is_already_a_topic_word() -> None:
    """The invariant that keeps the two vocabularies from disagreeing: the
    lexicon maps non-topics onto topics, so a key that is itself a topic word
    would mean intent.py and lexicon.py both claim to own it."""
    hints = topic_hints()
    for entry in load_seed_lexicon().entries():
        assert entry.key not in hints, f"{entry.key!r} is already in _TOPIC_HINTS"


def test_every_seed_category_is_a_real_catalog_category() -> None:
    """`load_seed_lexicon` cannot check this without depending on the catalog, so
    it is checked here. A category hint naming a category no newsletter carries
    is dead weight — it would never boost anything, and would look like it did."""
    real = {n.category for n in load_seed_catalog().newsletters}
    for entry in load_seed_lexicon().entries():
        for category in entry.categories:
            assert category in real, f"{entry.key!r} hints unknown category {category!r}"


def test_seed_terms_are_lowercase_single_tokens_and_never_echo_the_key() -> None:
    """An expansion term that repeats the key adds no information but doubles
    that key's weight on the expansion leg."""
    for entry in load_seed_lexicon().entries():
        key_tokens = set(entry.tokens)
        for term in entry.terms:
            assert term == term.lower()
            assert term not in key_tokens, f"{entry.key!r} expands to itself via {term!r}"


def test_longest_phrase_wins_over_a_shorter_prefix() -> None:
    """`supreme` and `supreme court` are both in the seed precisely to pin this.
    Without longest-first matching, "supreme court rulings" resolves to streetwear."""
    lex = load_seed_lexicon()
    spans = lex.match(["supreme", "court", "rulings"])
    assert [(s, e, entry.key) for s, e, entry in spans] == [(0, 2, "supreme court")]

    # The shorter key still matches when the longer phrase is absent.
    spans = lex.match(["supreme", "hoodie"])
    assert [entry.key for _, _, entry in spans] == ["supreme"]


def test_match_returns_non_overlapping_spans_in_order() -> None:
    lex = build_lexicon(
        [
            LexiconEntry(key="maga", terms=("politics",)),
            LexiconEntry(key="jordans", terms=("sneakers",)),
        ]
    )
    spans = lex.match(["maga", "and", "jordans"])
    assert [(s, e, entry.key) for s, e, entry in spans] == [
        (0, 1, "maga"),
        (2, 3, "jordans"),
    ]


def test_unknown_terms_match_nothing() -> None:
    assert load_seed_lexicon().match(["zzzqqq", "wwwvvv"]) == []


def test_add_makes_an_entry_live_immediately() -> None:
    """The index holds a reference to the Lexicon, so a learned entry must be
    visible to the next search with no rebuild."""
    lex = Lexicon()
    assert lex.match(["ozempic"]) == []
    lex.add(LexiconEntry(key="ozempic", terms=("health",), source="ai"))
    assert [e.key for _, _, e in lex.match(["ozempic"])] == ["ozempic"]


def test_add_widens_the_scan_window_for_a_longer_phrase() -> None:
    """A multi-token entry added to a lexicon whose keys were all single tokens
    must still be reachable — the phrase scan is bounded by the longest key."""
    lex = build_lexicon([LexiconEntry(key="maga", terms=("politics",))])
    lex.add(LexiconEntry(key="make america great again", terms=("politics",)))
    spans = lex.match(["make", "america", "great", "again"])
    assert [e.key for _, _, e in spans] == ["make america great again"]


def test_negative_entry_matches_but_contributes_nothing() -> None:
    """A negative entry is how "we asked and found nothing" is remembered. It has
    to MATCH — that is what stops the interpreter being asked twice — while
    resolving to no terms."""
    entry = negative_entry("Some Person Name")
    assert entry.key == "some person name"
    assert entry.resolves is False
    lex = build_lexicon([entry])
    assert [e.key for _, _, e in lex.match(["some", "person", "name"])] == [
        "some person name"
    ]


def test_seed_entries_resolve() -> None:
    assert all(e.resolves for e in load_seed_lexicon().entries())


@pytest.mark.parametrize(
    "raw",
    [
        {"key": ""},
        {"key": "   "},
        {"key": "one two three four five"},
    ],
)
def test_malformed_entries_raise_rather_than_degrade_quietly(raw: dict) -> None:
    """A bad key would otherwise simply never match, and a search feature that
    silently does nothing is the hardest kind of regression to notice."""
    with pytest.raises(ValueError):
        entry_from_dict(raw)


def test_duplicate_keys_raise(tmp_path) -> None:
    path = tmp_path / "dupes.json"
    path.write_text(json.dumps([{"key": "maga"}, {"key": "MAGA"}]))
    with pytest.raises(ValueError, match="duplicate"):
        load_seed_lexicon(path)


def test_a_key_that_is_a_topic_word_raises(tmp_path) -> None:
    path = tmp_path / "collide.json"
    path.write_text(json.dumps([{"key": "fashion", "terms": ["style"]}]))
    with pytest.raises(ValueError, match="topic word"):
        load_seed_lexicon(path)


def test_classify_intent_reads_a_brand_as_a_topic_browse() -> None:
    """'jordans' is a topic query spelled as a brand. Without the lexicon it is
    GENERIC; with it, the entity path leads with topics."""
    lex = load_seed_lexicon()
    assert classify_intent("jordans") is Intent.GENERIC
    assert classify_intent("jordans", lex) is Intent.TOPIC


def test_classify_intent_is_unchanged_without_a_lexicon() -> None:
    """The parameter is optional and every existing caller omits it."""
    assert classify_intent("ai") is Intent.TOPIC
    assert classify_intent("Lenny Rachitsky") is Intent.CREATOR
    assert classify_intent("some newsletter") is Intent.PUBLICATION
