"""Query rewriting: what the user typed → what to actually search for.

This sits *above* the index so both backends benefit from one implementation.
`NewsletterSearchIndex` and `TypesenseCatalogIndex` each consume an
`ExpandedQuery` rather than re-deriving region facets, filler stripping and
lexicon expansion in two places.

The step order below is load-bearing and not obvious, so it is spelled out:

1. **Lexicon phrase match, on the raw tokens, before anything else.** Region
   extraction would otherwise eat words a lexicon phrase needs. Measured:
   `extract_region(tokenize("make america great again"))` returns
   `("United States", ["make", "great", "again"])` — it consumes *america* and
   silently filters every result to the United States shelf, which is both the
   wrong facet and a near-empty one.
2. Region extraction over whatever the lexicon did not claim.
3. Filler stripping over what survives, and never over lexicon-claimed tokens.
4. Coverage terms exclude lexicon-claimed tokens, or a four-token phrase like
   "make america great again" demands four-term BM25 coverage and the
   `0.25 + 0.75 * coverage` multiplier in the ranker crushes every candidate.

Nothing here is stateful and nothing here scores — it produces the inputs the
ranker weights. With `lexicon=None` it reproduces the previous behaviour exactly,
which is what lets the golden harness compare the two.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from .lexicon import Lexicon

_TOKEN_RE = re.compile(r"[a-z0-9]+")


def tokenize(text: str) -> list[str]:
    return _TOKEN_RE.findall(text.lower())


# Region-aware queries. Region names are deliberately NOT in the BM25 text (see
# Newsletter.search_text), so "canadian tech" would otherwise miss the Canada
# shelf. Instead, region words are detected in the query, stripped from the
# search terms, and applied as the exact region facet — typing "canadian tech"
# behaves like the Canada facet + "tech". Keys are single tokens or two-token
# phrases; longer phrases are matched first so "southeast asian" never
# half-matches as East Asia. Global is intentionally unmapped: restricting
# "international news" to the Global tag would hide regional titles.
_REGION_TERMS: dict[str, str] = {
    "canada": "Canada",
    "canadian": "Canada",
    "india": "India",
    "indian": "India",
    "usa": "United States",
    "america": "United States",
    "american": "United States",
    "united states": "United States",
    "uk": "United Kingdom",
    "britain": "United Kingdom",
    "british": "United Kingdom",
    "united kingdom": "United Kingdom",
    "europe": "Europe",
    "european": "Europe",
    "africa": "Africa",
    "african": "Africa",
    "australia": "Australia",
    "australian": "Australia",
    "latam": "Latin America",
    "latin america": "Latin America",
    "latin american": "Latin America",
    "middle east": "Middle East",
    "middle eastern": "Middle East",
    "east asia": "East Asia",
    "east asian": "East Asia",
    "southeast asia": "Southeast Asia",
    "southeast asian": "Southeast Asia",
    "south asia": "South Asia",
    "south asian": "South Asia",
}

# Natural-language filler ("popular canadian newsletters") that carries no
# ranking signal on this corpus: every entry is a newsletter, and readership
# already boosts the popular ones.
_QUERY_FILLER = {"newsletter", "newsletters", "popular", "best", "top"}


def extract_region(terms: list[str]) -> tuple[str | None, list[str]]:
    """Pull a region mention out of tokenized query terms. Returns the mapped
    region tag (or None) and the remaining terms. The last mention wins when a
    query somehow names two regions."""
    region: str | None = None
    remaining: list[str] = []
    i = 0
    while i < len(terms):
        two = " ".join(terms[i : i + 2])
        if i + 1 < len(terms) and two in _REGION_TERMS:
            region = _REGION_TERMS[two]
            i += 2
            continue
        if terms[i] in _REGION_TERMS:
            region = _REGION_TERMS[terms[i]]
            i += 1
            continue
        remaining.append(terms[i])
        i += 1
    return region, remaining

# Lexicon-claimed tokens are masked out before `extract_region` runs, so that it
# can be reused verbatim rather than reimplemented with index tracking (which
# would be a second copy of the region rules, free to drift). The mask is unique
# per position, cannot be produced by `tokenize` (which emits [a-z0-9]+ only),
# and is not a region word or a filler word — so masked positions pass through
# untouched and map back exactly.
_MASK = "\x00lex"


def _mask(index: int) -> str:
    return f"{_MASK}{index}"


def _is_mask(token: str) -> bool:
    return token.startswith(_MASK)


def _unmask(token: str) -> int:
    return int(token[len(_MASK) :])


@dataclass(frozen=True)
class ExpandedQuery:
    """Everything the ranker needs to know about a query."""

    raw: str
    # Literal terms the user typed, minus region and filler words.
    terms: tuple[str, ...]
    # World-knowledge terms the lexicon supplied. Scored on their own leg, well
    # below the literal one.
    expansion_terms: tuple[str, ...]
    # Categories the query implies. A nudge on rows that already qualify — never
    # a filter, so a wrong guess reorders instead of hiding.
    category_hints: tuple[str, ...]
    region: str | None
    # What multi-word coverage judges: literal terms only, excluding any claimed
    # by a lexicon phrase.
    coverage_terms: tuple[str, ...]
    # Literal tokens a *resolving* lexicon entry claimed. Prefix expansion is
    # skipped for these: they are words we understand, so guessing at completions
    # of them is exactly the "maga" -> "magasin"/"magazine" failure.
    lexicon_tokens: frozenset[str]
    # The text handed to the embedder.
    semantic_text: str
    # Which lexicon keys fired, including negative ones. Used to decide whether
    # the query is already understood.
    matched_keys: tuple[str, ...]

    @property
    def is_browse(self) -> bool:
        """The query was entirely region and filler ("popular canadian
        newsletters") — browse the facet rather than search."""
        return not self.terms and not self.expansion_terms


def rewrite_query(query: str, lexicon: "Lexicon | None" = None) -> ExpandedQuery:
    raw_terms = tokenize(query)

    spans = lexicon.match(raw_terms) if lexicon is not None else []
    matched_keys = tuple(entry.key for _, _, entry in spans)
    # Only *resolving* entries claim their tokens. A negative entry records that
    # we looked the phrase up and found nothing — it must still register in
    # `matched_keys` so the interpreter is not asked again, but it should not
    # suppress prefix expansion or shrink coverage, because string similarity is
    # then the only signal left.
    claimed = {
        i for start, end, entry in spans if entry.resolves for i in range(start, end)
    }
    # Tokens belonging to a resolved *phrase* (more than one token) are dropped
    # from the literal leg entirely. On their own they are noise: "make", "great"
    # and "again" out of "make america great again" match a refactoring
    # newsletter and a product newsletter on sheer commonness, and the literal
    # leg outweighs the expansion leg 0.60 to 0.24 — so the junk wins. The
    # phrase's *meaning* is already carried by its expansion terms.
    #
    # A single-token key keeps its literal term: "maga" may genuinely name a
    # publication, and one token is specific enough not to be noise.
    phrase = {
        i
        for start, end, entry in spans
        if entry.resolves and end - start > 1
        for i in range(start, end)
    }

    masked = [
        _mask(i) if i in claimed else term for i, term in enumerate(raw_terms)
    ]
    region, surviving = extract_region(masked)

    terms: list[str] = []
    for token in surviving:
        if _is_mask(token):
            index = _unmask(token)
            if index not in phrase:
                terms.append(raw_terms[index])
        elif token not in _QUERY_FILLER:
            terms.append(token)

    lexicon_tokens = frozenset(raw_terms[i] for i in claimed)

    literal = set(terms)
    expansion: list[str] = []
    hints: list[str] = []
    for _, _, entry in spans:
        for term in entry.terms:
            # Expansion terms are re-tokenized: a seed entry may carry a phrase,
            # and BM25 scores tokens.
            for token in tokenize(term):
                if token not in literal and token not in expansion:
                    expansion.append(token)
        for category in entry.categories:
            if category not in hints:
                hints.append(category)

    coverage = tuple(t for t in terms if len(t) >= 3 and t not in lexicon_tokens)

    # The embedder sees the expanded text — this is how world knowledge reaches
    # the semantic leg. Preserve the previous behaviour exactly when nothing
    # fired and nothing was stripped: embed the raw query, so an existing
    # semantic result is bit-for-bit unchanged.
    if not expansion and len(terms) == len(raw_terms):
        semantic_text = query
    else:
        semantic_text = " ".join((*terms, *expansion))

    return ExpandedQuery(
        raw=query,
        terms=tuple(terms),
        expansion_terms=tuple(expansion),
        category_hints=tuple(hints),
        region=region,
        coverage_terms=coverage,
        lexicon_tokens=lexicon_tokens,
        semantic_text=semantic_text,
        matched_keys=matched_keys,
    )
