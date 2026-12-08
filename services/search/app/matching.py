"""The one implementation of "this term might match that token".

Every ranker in this service needs to decide whether a query term matches a
document token, and every one of them used to answer it separately. A `grep` for
`startswith` across ranking code found **seven** implementations: two in
`NewsletterSearchIndex`, one in `EntitySearchIndex` (a verbatim copy of a bug the
catalog index had already fixed), and four more expressed as Typesense parameters.
Fixing one fixed one endpoint, and the reported bug stayed live on the others.

So this module owns the operation, and `tests/test_no_second_matcher.py` fails the
build if a ranking module grows its own `startswith` again.

## The invariant

**A guess is always worth strictly less than a confirmation.**

Matching returns a `MatchKind` rather than a bool, so the *caller cannot forget* that
a prefix hit is weaker — it has to choose a weight for each kind. That is the whole
design: the previous `_author_match` returned `bool`, and an exact author match and a
half-typed guess both added `AUTHOR_WEIGHT` (0.80, the largest single weight in the
ranker). Typing "maga" prefix-matched the authors "Create! Magazine" and
"Craftsmanship Magazine" and put both above every politics newsletter.

Note the failure was *not* fixed by narrowing which terms may prefix-match — that
only helps terms someone thought to list. Making the guess worth less fixes every
term in the language, including ones nobody has typed yet.

The same rule already existed on the client — `matchTier` in
`apps/web/src/lib/discover/merge.ts` scores exact above prefix above token-overlap —
so this brings the server in line with the house rule rather than inventing one.
"""

from __future__ import annotations

from enum import IntEnum
from typing import Collection, Sequence

# A one-character term prefixes half the vocabulary; expanding it is noise, not
# search-as-you-type.
MIN_PREFIX_CHARS = 2

# Fan-out cap for prefix expansion. Above every real fan-out on the live catalog
# ("fin" → 6, "ai" → 4) and below the point where a short prefix becomes a
# vocabulary dump.
MAX_PREFIX_MATCHES = 12


class MatchKind(IntEnum):
    """How a query term matched — ordered, so `>` is a meaningful comparison and
    a caller can write `if kind >= MatchKind.PREFIX`."""

    NONE = 0
    PREFIX = 1
    EXACT = 2


def classify_match(
    term: str,
    tokens: Collection[str],
    *,
    resolved: frozenset[str] = frozenset(),
    min_chars: int = MIN_PREFIX_CHARS,
) -> MatchKind:
    """How `term` matches `tokens` — exact token, prefix of a token, or not at all.

    `resolved` names terms the query lexicon understood. Those match by exact token
    only: a word we have a definition for is not a half-typed prefix of something
    else. This is a *narrowing* on top of the weighting, not a substitute for it —
    it only helps terms the lexicon happens to know.
    """
    if not term:
        return MatchKind.NONE
    for token in tokens:
        if token == term:
            return MatchKind.EXACT
    if len(term) < min_chars or term in resolved:
        return MatchKind.NONE
    for token in tokens:
        if token.startswith(term):
            return MatchKind.PREFIX
    return MatchKind.NONE


def best_match(
    terms: Sequence[str],
    tokens: Collection[str],
    *,
    resolved: frozenset[str] = frozenset(),
    min_chars: int = MIN_PREFIX_CHARS,
) -> MatchKind:
    """The strongest match any of `terms` makes against `tokens`.

    Strongest, not first: a query whose second term matches exactly must not be
    scored as a prefix guess because its first term happened to be one.
    """
    best = MatchKind.NONE
    for term in terms:
        kind = classify_match(term, tokens, resolved=resolved, min_chars=min_chars)
        if kind > best:
            best = kind
            if best is MatchKind.EXACT:
                break
    return best


def stem_overlap(term: str, tokens: Collection[str], *, min_chars: int = 4) -> bool:
    """Whether `term` and any of `tokens` share a stem, in **either** direction.

    "nutrition" against a document containing "nutritional", or "nutritional"
    against a document containing "nutrition". Both are guesses — one of the two
    words was never written — so a caller must weight this below a whole-token
    match, never as equal coverage.

    `min_chars` is higher than for `classify_match` (4, not 2): this is used to
    judge how much of a *multi-word* query a document covers, where a two-letter
    overlap between different words is coincidence rather than a shared stem.
    """
    if len(term) >= min_chars and any(t.startswith(term) for t in tokens):
        return True
    return any(len(t) >= min_chars and term.startswith(t) for t in tokens)


def prefix_candidates(
    term: str,
    vocab: Collection[str],
    *,
    resolved: frozenset[str] = frozenset(),
    min_chars: int = MIN_PREFIX_CHARS,
    max_matches: int = MAX_PREFIX_MATCHES,
) -> list[str]:
    """Vocabulary tokens `term` could be growing into, for search-as-you-type.

    Empty when `term` is already a whole word in `vocab` ("ai" is not a half-typed
    "aiweekly"), when the lexicon resolved it, or when it is too short. Sorted and
    capped so the result is deterministic and bounded.

    Callers **must** score these on a leg of their own, below the literal terms.
    `BM25Okapi.get_scores` sums the terms it is handed with no per-term weighting,
    so passing these in the same list as the typed terms is precisely the bug this
    module exists to prevent.
    """
    if len(term) < min_chars or term in resolved or term in vocab:
        return []
    matches = sorted(v for v in vocab if v != term and v.startswith(term))
    return matches[:max_matches]


def last_term_prefix_candidates(
    terms: Sequence[str],
    vocab: Collection[str],
    *,
    resolved: frozenset[str] = frozenset(),
    **kwargs,
) -> list[str]:
    """`prefix_candidates` for the only term that can be mid-word.

    Every earlier term had a space typed after it, so it is finished by
    construction. Expanding all of them multiplied the noise by the term count.
    """
    if not terms:
        return []
    return prefix_candidates(terms[-1], vocab, resolved=resolved, **kwargs)
