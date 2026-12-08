"""Golden discovery queries: what a human says, and what search must return.

Fixtures live here rather than in a `test_*.py` module on purpose. pytest collects
test modules, and a test module whose parametrisation list quietly became empty
still reports green — the classic vacuous pass. Keeping the data in a plain module
means `test_golden_queries.py` can assert things *about the fixture set itself*
(see `test_golden_set_covers_both_directions`) and fail when it thins out.

Two groups:

* `NEW_BEHAVIOUR` — queries that are broken today. Every one of these must FAIL
  against an index built without the lexicon; `test_harness_bites_the_old_behaviour`
  enforces that on every run, so a case that starts passing for unrelated reasons
  is reported as a vacuous fixture rather than silently inflating the pass count.
* `NO_REGRESSION` — queries that work today and must keep working. These are the
  guard on "expansion re-ranks, never buries".
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Iterable


@dataclass(frozen=True)
class GoldenQuery:
    query: str
    # At least one result inside `within` carries one of these categories.
    expect_categories: tuple[str, ...] = ()
    # At least one of these domains appears inside `within`.
    expect_domains: tuple[str, ...] = ()
    # None of these appear inside `within` — the anti-cases, which are what stop
    # a "relevant result is present somewhere" assertion from passing vacuously
    # while the top of the list is still junk.
    forbid_domains: tuple[str, ...] = ()
    within: int = 5
    why: str = ""


def satisfies(golden: GoldenQuery, hits: Iterable) -> bool:
    """Whether `hits` (SearchHit objects, ranked) meet every stated expectation."""
    top = list(hits)[: golden.within]
    categories = {h.newsletter.category for h in top}
    domains = {h.newsletter.domain for h in top}

    if golden.expect_categories and not (set(golden.expect_categories) & categories):
        return False
    if golden.expect_domains and not (set(golden.expect_domains) & domains):
        return False
    if set(golden.forbid_domains) & domains:
        return False
    return True


def explain(golden: GoldenQuery, hits: Iterable) -> str:
    """A readable ranking for assertion messages — a bare `assert False` on a
    ranking bug tells you nothing about which way it went wrong."""
    top = list(hits)[: golden.within]
    if not top:
        return "(no results)"
    return ", ".join(f"{h.newsletter.name}[{h.newsletter.category}]" for h in top)


# --- broken today ----------------------------------------------------------
#
# Note `magasin.substack.com` — "Laura Reilly's shopping and style
# recommendations" — is forbidden for `maga` and *expected* for `jordans`. One
# row, both directions: a fix that simply suppressed Magasin would pass the maga
# case and fail the jordans one.

NEW_BEHAVIOUR: tuple[GoldenQuery, ...] = (
    GoldenQuery(
        query="maga",
        expect_categories=("politics", "news"),
        forbid_domains=("magasin.substack.com", "quantamagazine.org", "dezeen.com"),
        why="An acronym for a political movement. Today the prefix expander turns "
        "it into 'magasin'/'magazine' and returns a fashion, a science and a "
        "design title — words that merely start with the letters typed.",
    ),
    GoldenQuery(
        query="make america great again",
        expect_categories=("politics", "news"),
        why="The expansion of the same acronym. Also the region trap: "
        "extract_region() eats 'america' and would silently filter every result "
        "to the United States shelf.",
    ),
    GoldenQuery(
        query="jordans",
        expect_categories=("fashion",),
        why="A shoe brand. Returns nothing at all today; the embedder puts the "
        "best fashion title at cosine 0.091 against a 0.40 floor.",
    ),
    GoldenQuery(
        query="sneakers",
        expect_categories=("fashion",),
        why="The category word itself. Also nothing today — 0.255 against a 0.40 floor.",
    ),
    GoldenQuery(
        query="trump",
        expect_categories=("politics", "news"),
        why="A politician's name. Nothing today, though the catalog carries nine "
        "politics titles; the two right answers sit at cosine 0.230 and 0.227.",
    ),
)


# --- works today, must keep working ----------------------------------------

NO_REGRESSION: tuple[GoldenQuery, ...] = (
    GoldenQuery(
        query="jordan",
        expect_domains=("chinatalk.media",),
        within=3,
        why="THE case for 'expansion re-ranks, never buries'. Jordan Schneider "
        "writes ChinaTalk, so a person beats the shoe brand one character away. "
        "Structurally safe: AUTHOR_WEIGHT 0.8 dominates EXPANSION_WEIGHT 0.24.",
    ),
    GoldenQuery(
        query="react",
        expect_domains=("reactnewsletter.com",),
        within=3,
        why="A plain keyword match must stay a plain keyword match.",
    ),
    GoldenQuery(
        query="matt levine",
        expect_domains=("bloomberg.com",),
        within=3,
        why="Author search across two tokens.",
    ),
    GoldenQuery(
        query="fin",
        expect_categories=("finance",),
        why="Search-as-you-type. 'fin' is not a whole word, so prefix expansion "
        "must still fire for it — this is the case that stops the _expand_terms "
        "fix from simply deleting the feature.",
    ),
    GoldenQuery(
        query="canadian",
        expect_domains=("readthepeak.com", "betakit.com"),
        why="A region word resolves to the Canada facet. Must survive the lexicon "
        "being consulted before extract_region().",
    ),
)


GOLDEN: tuple[GoldenQuery, ...] = NEW_BEHAVIOUR + NO_REGRESSION
