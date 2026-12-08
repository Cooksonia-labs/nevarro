"""Search ranking: keyword relevance (BM25) + semantic similarity + PageRank
authority.

The final score blends three signals:
  * BM25 keyword relevance, normalized to [0,1] per query;
  * semantic cosine similarity (optional — only when an embedder is supplied),
    which lets a query surface meaning-related newsletters even with no shared
    keyword; and
  * PageRank authority (`Newsletter.pagerank`), which breaks ties toward
    well-cited newsletters.

Without an embedder the index behaves exactly as before (BM25 + authority), so
semantic search is a clean, optional enhancement.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING, Sequence

from rank_bm25 import BM25Okapi

from .catalog import Catalog, Newsletter
from .embeddings import Embedder, cosine_all, unit_matrix
from .matching import (
    MAX_PREFIX_MATCHES,
    MIN_PREFIX_CHARS,
    MatchKind,
    best_match,
    last_term_prefix_candidates,
    stem_overlap,
)

# The query-text primitives (tokenize / region facets / filler) live in
# `rewrite`, the query layer, and are re-exported here because `entity_index`,
# `typesense_index` and several test modules import them from this module.
# The re-export keeps those call sites untouched; the dependency runs one way
# (search imports rewrite, never the reverse) so the two do not form a cycle.
from .rewrite import (  # noqa: F401
    _QUERY_FILLER,
    _REGION_TERMS,
    ExpandedQuery,
    extract_region,
    rewrite_query,
    tokenize,
)

if TYPE_CHECKING:
    from .lexicon import Lexicon


@dataclass(frozen=True)
class SearchHit:
    newsletter: Newsletter
    score: float


def _normalize(scores, index: int, top: float) -> float:
    """One BM25 leg's score for a document, scaled to [0,1] against that leg's
    own best hit. Per-leg rather than global, so the weights applied to each leg
    are comparable — a leg's top result is 1.0 whatever its raw BM25 scale."""
    raw = scores[index] if index < len(scores) else 0.0
    return (raw / top) if top > 0 and raw > 0 else 0.0


class NewsletterSearchIndex:
    """In-memory index over a catalog. Rebuilt when the catalog changes."""

    BM25_WEIGHT = 0.6
    SEMANTIC_WEIGHT = 0.5
    AUTHORITY_WEIGHT = 0.3
    # Typing a writer's name should rank the newsletters that person actually
    # writes above incidental text matches — a description that merely mentions
    # someone, or a lexicon entry firing on a brand one character away ("jordan"
    # the writer vs "jordans" the shoes). Larger than BM25_WEIGHT so an author
    # match beats a perfect keyword score, and far larger than EXPANSION_WEIGHT
    # so world knowledge can never bury a real person.
    #
    # This is the weight for an EXACT author token only. See AUTHOR_PREFIX_WEIGHT.
    AUTHOR_WEIGHT = 0.8
    # A half-typed author name. Above PREFIX_WEIGHT because a person's name is a
    # more specific thing to be typing than an arbitrary vocabulary word, and far
    # below BM25_WEIGHT so it can never outrank a real content match. Sizing this
    # correctly is what generalises the "maga" fix: with a flat AUTHOR_WEIGHT for
    # both kinds, any term that happened to prefix an author token — "magaz",
    # "crafts", "sneak" — led the results, whether or not the lexicon knew it.
    AUTHOR_PREFIX_WEIGHT = 0.25
    # Typing a PUBLICATION's name should rank that publication. This existed for
    # authors and not for names, and the asymmetry was the whole bug: an author
    # match earns AUTHOR_WEIGHT (0.80, deliberately above a perfect keyword
    # score) AND is exempt from the partial-coverage multiplier below, while an
    # exact full-name match earned nothing and competed on BM25 alone — where
    # its one or two name tokens are diluted inside a `search_text` whose
    # description runs 10-40x longer.
    #
    # Measured on the live catalog: query "Nielsen Norman Group" ranked
    #   1.3687 Norman Ornstein      (author "Norman Ornstein",      1 of 3 terms)
    #   1.3214 Jakob Nielsen on UX  (author "Jakob Nielsen",        1 of 3 terms)
    #   1.2133 Anonymous Media Group(author "Anonymous Media Group",1 of 3 terms)
    #   0.8826 Nielsen Norman Group (author EMPTY, 3 of 3 terms)  <- the answer
    # 117 of the 237 seed rows carry no author at all, so half the catalog could
    # never earn the bonus that was beating it.
    #
    # Priced by KIND, like the author bonus above, not as one scaled number.
    # A graded `weight * coverage * completeness` was tried first and is NOT
    # sufficient — the distractors score on BOTH fields at once. Measured on the
    # reduced fixture in `tests/test_name_search.py`: "Norman Ornstein" earns
    # author-exact 0.80 PLUS a partial name bonus of 0.15 = 0.95, which beats an
    # exact match held at 0.90. Any single weight big enough to win that is also
    # big enough to let one shared token hijack an author query.
    #
    # So a FULL name match is treated as its own event — the user typed this
    # publication's entire name — and priced above AUTHOR_WEIGHT, while partial
    # overlap stays graded and strictly below it:
    #
    #   NAME_EXACT_WEIGHT  1.20  every name token typed  -> beats 0.80 + partial
    #   NAME_WEIGHT        0.60  graded, cannot outrank a real author match
    #
    # "Full" means the whole NAME was typed (completeness == 1) and the name
    # explains at least half the query, so a one-word generic title cannot be
    # "fully matched" by a long query that merely contains it.
    #
    # Exact tokens only — no stem/prefix allowance — because a prefix-matched
    # name is the same class of error as the "maga" -> "Create! Magazine" bug
    # that `_author_match` was rewritten to price correctly.
    NAME_EXACT_WEIGHT = 1.2
    NAME_WEIGHT = 0.6
    # Below this share of the query, a fully-typed name is still only a partial
    # answer to what was asked.
    NAME_EXACT_MIN_COVERAGE = 0.5
    # Readership nudge: among newsletters already relevant to the query, the more
    # widely-read ones rank a little higher. Kept modest so a hugely popular but
    # only loosely-relevant title never buries a precise niche match.
    POPULARITY_WEIGHT = 0.25
    # A newsletter with no keyword match is still a candidate if it's at least
    # this semantically close to the query. Calibrated for the potion-base-8M
    # static model, whose cosine scale runs lower than a transformer's: against
    # the real catalog, genuinely-related keyword-less matches land at ~0.42+
    # (money→Money Stuff 0.46, investing→Money Stuff 0.42, design→Sidebar 0.48)
    # while topic noise stays ≤0.32, so 0.40 is the separating floor.
    #
    # Deliberately NOT retuned when the lexicon landed. The floor cannot fix the
    # queries the lexicon exists for: measured against the real catalog, "maga"
    # sits at 0.547 from *Magasin* (wrong) and 0.230 from *Letters from an
    # American* (right), so no threshold separates them. The lexicon changes the
    # text being embedded instead, which moves both numbers the right way.
    SEMANTIC_FLOOR = 0.40

    # World-knowledge terms the lexicon supplied for a query the user did not
    # type. 40% of BM25_WEIGHT, so a *perfect* expansion match (1.0 × 0.24) can
    # never reach a perfect literal match (1.0 × 0.60). That inequality is the
    # whole contract of "expansion re-ranks, never buries".
    EXPANSION_WEIGHT = 0.24
    # Search-as-you-type guessing at a half-typed word — pure string similarity,
    # the weakest signal here, so it sits below world knowledge. Enough for "fin"
    # to surface finance titles, not enough for a guessed completion to lead.
    PREFIX_WEIGHT = 0.15
    # A category the query implies. Applied only to rows that already qualified,
    # so it reorders and never admits — otherwise "maga" would dump every
    # politics newsletter into the results whether or not it related. Sized like
    # POPULARITY_WEIGHT: enough to order a tie, not enough to move a non-match.
    CATEGORY_HINT_WEIGHT = 0.12

    # Only a term that is not already a whole word gets prefix-expanded, and
    # never more than this many completions — above every real fan-out on the
    # live catalog ("fin" → 6, "ai" → 4) and below a vocabulary dump.
    PREFIX_MIN_CHARS = MIN_PREFIX_CHARS
    PREFIX_MAX_MATCHES = MAX_PREFIX_MATCHES
    # What a prefix overlap contributes to multi-word coverage, against 1.0 for a
    # whole-token match. Coverage drives a multiplier of up to 4×, so a guess
    # counting as a full term would give it more leverage than any additive
    # weight above.
    PREFIX_COVERAGE = 0.5

    def __init__(
        self,
        catalog: Catalog,
        embedder: Embedder | None = None,
        *,
        lexicon: "Lexicon | None" = None,
    ) -> None:
        self._catalog = catalog
        self._embedder = embedder
        # Held by reference, not copied: the interpreter writes learned entries
        # in place, and they must be live on the next search without an index
        # rebuild. `None` stays a supported path — it is what the golden
        # harness compares against to prove the lexicon is doing the work.
        self._lexicon = lexicon
        self._corpus = [tokenize(n.search_text) for n in catalog.newsletters]
        self._token_sets = [set(doc) for doc in self._corpus]
        self._bm25 = BM25Okapi(self._corpus) if self._corpus else None
        # Author name tokens per newsletter, for the author-match bonus.
        self._author_tokens = [tokenize(n.author) for n in catalog.newsletters]
        # Publication name tokens, for the name-match bonus. Kept separate from
        # `_token_sets` (which is the whole `search_text`) precisely because the
        # name is the field the bonus is about — folding it into the blob is what
        # made it invisible to the ranker.
        self._name_tokens = [frozenset(tokenize(n.name)) for n in catalog.newsletters]
        # Vocabulary for prefix expansion. The discover box searches as you type,
        # so a partial term like "fin" must match "finance"/"financial" before
        # it's fully typed — BM25 alone only matches whole tokens.
        self._vocab: set[str] = {tok for doc in self._corpus for tok in doc}

        # Precompute catalog embeddings once (only when semantic is enabled),
        # plus a row-normalized matrix so scoring them is one matrix product
        # rather than one pure-Python cosine per catalog row per query.
        self._embeddings: list[list[float]] | None = None
        self._matrix = None
        if embedder is not None and catalog.newsletters:
            self._embeddings = embedder.embed([n.search_text for n in catalog.newsletters])
            self._matrix = unit_matrix(self._embeddings)

    def _term_coverage(self, idx: int, sig: Sequence[str]) -> float:
        """How much of the query this newsletter actually covers.

        Returns a float, not a count: a prefix overlap contributes
        `PREFIX_COVERAGE`, not a whole term. This feeds a multiplier of up to 4×
        (`0.25 + 0.75 * coverage`), which is more leverage than any additive
        weight in the ranker — so letting a guess saturate it would undo the
        tiering everywhere else.
        """
        tokens = self._token_sets[idx]
        covered = 0.0
        for term in sig:
            if term in tokens:
                covered += 1.0
            elif stem_overlap(term, tokens):
                # A shared stem in either direction — the query term growing into
                # a document token, or a longer form of one. Both are guesses.
                covered += self.PREFIX_COVERAGE
        return covered

    def _author_match(
        self, idx: int, terms: Sequence[str], *, resolved: frozenset[str] = frozenset()
    ) -> MatchKind:
        """How strongly any query term names this newsletter's author.

        Returns the *kind* of match, not a bool, because the two are not worth the
        same. This method used to return a bool and the caller added a flat
        `AUTHOR_WEIGHT` (0.80 — the largest single weight here) for either. In
        production "maga" prefix-matched the authors "Create! Magazine" and
        "Craftsmanship Magazine" and put both above every politics newsletter.

        Narrowing which terms may prefix-match only ever helps terms someone
        thought to list; pricing the guess correctly fixes every term. See
        `matching.py`.
        """
        return best_match(terms, self._author_tokens[idx], resolved=resolved)

    def _name_score(self, idx: int, terms: Sequence[str]) -> float:
        """Score contribution for the query naming this publication.

        Two fractions decide it:

        * coverage — how much of the QUERY the name explains. Stops a long query
          being answered by a title that happens to share one word.
        * completeness — how much of the NAME the user actually typed. Stops a
          one-token overlap with a long title ("Nielsen" against "Jakob Nielsen
          on UX") reading as a name match.

        Typing the whole name earns `NAME_EXACT_WEIGHT`; anything less is graded
        by the product and capped below `AUTHOR_WEIGHT`. See the constants for
        why a single graded weight cannot work here.

        Exact token membership only. A stem or prefix allowance would recreate
        the error `_author_match` exists to price: a term that merely begins a
        name token is a guess, and a guess must not earn the weight that
        outranks a perfect keyword score.
        """
        name = self._name_tokens[idx]
        if not name or not terms:
            return 0.0
        query = set(terms)
        shared = len(query & name)
        if not shared:
            return 0.0
        coverage = shared / len(query)
        completeness = shared / len(name)
        if completeness == 1.0 and coverage >= self.NAME_EXACT_MIN_COVERAGE:
            return self.NAME_EXACT_WEIGHT
        return self.NAME_WEIGHT * coverage * completeness

    def _prefix_terms(
        self, terms: Sequence[str], *, resolved: frozenset[str] = frozenset()
    ) -> list[str]:
        """Completions for the word the user may still be typing.

        Thin wrapper over the shared matcher, kept because the vocabulary and the
        caps belong to this index. Scored on its own leg at `PREFIX_WEIGHT` —
        `BM25Okapi.get_scores` sums the terms it is handed with no per-term
        weighting, so these must never travel in the same list as typed terms.
        """
        return last_term_prefix_candidates(
            terms,
            self._vocab,
            resolved=resolved,
            min_chars=self.PREFIX_MIN_CHARS,
            max_matches=self.PREFIX_MAX_MATCHES,
        )

    def search(
        self, query: str, limit: int = 20, region: str | None = None
    ) -> list[SearchHit]:
        if self._bm25 is None or not tokenize(query):
            return []

        # Region facets, filler stripping and lexicon expansion all happen in
        # `rewrite_query`, above the index, so the Typesense backend applies the
        # identical rules. An explicit region param still wins over an inferred one.
        rw = rewrite_query(query, self._lexicon)
        if region is None:
            region = rw.region
        terms = list(rw.terms)

        if rw.is_browse:
            # The whole query was region + filler — browse the facet, ranked by
            # authority and readership.
            hits: list[SearchHit] = [
                SearchHit(
                    newsletter=n,
                    score=self.AUTHORITY_WEIGHT * n.pagerank
                    + self.POPULARITY_WEIGHT * n.popularity,
                )
                for n in self._catalog.newsletters
                if region is None or n.region == region
            ]
            hits.sort(key=lambda h: h.score, reverse=True)
            return hits[:limit]

        # THREE separately-normalized BM25 legs, not one flat term list.
        # `BM25Okapi.get_scores` SUMS the scores of the terms it is handed with no
        # per-term weighting — which is exactly how a guessed completion came to
        # score as hard as the word the user typed. Scoring each group on its own
        # call is what makes the weights below mean anything. Three calls over the
        # live 577-document catalog measure ~0.6ms (one call over 245 rows is
        # clocked at 0.2ms in docs/OPEN-ITEMS.md), which is the price of being
        # able to weight them at all.
        prefix_terms = self._prefix_terms(terms, resolved=rw.lexicon_tokens)
        zeros = [0.0] * len(self._catalog.newsletters)
        literal = self._bm25.get_scores(terms) if terms else zeros
        expansion = (
            self._bm25.get_scores(list(rw.expansion_terms))
            if rw.expansion_terms
            else zeros
        )
        prefix = self._bm25.get_scores(prefix_terms) if prefix_terms else zeros
        literal_top = max(literal) if len(literal) else 0.0
        expansion_top = max(expansion) if len(expansion) else 0.0
        prefix_top = max(prefix) if len(prefix) else 0.0

        # Multi-word precision: a result that covers only part of the query is
        # down-weighted (below) so a lone common word ("street" in "street
        # photography", "1" in "formula 1 racing") plus a popular title can't ride
        # to the top — without *excluding* genuine partial matches (a nutrition
        # newsletter for "nutrition science"), which would gut coverage.
        # Coverage judges literal terms only, minus any a lexicon phrase claimed:
        # "make america great again" would otherwise demand four-term coverage
        # and the multiplier would crush every candidate.
        significant = list(rw.coverage_terms)
        multiword = len(significant) >= 2

        # Semantic similarity per newsletter (0 when semantic is disabled). The
        # embedded text is the EXPANDED query — this is how world knowledge
        # reaches the semantic leg. "maga" alone embeds at cosine 0.547 next to
        # *Magasin* and 0.230 from the politics titles; "maga trump republican
        # conservative election politics washington" embeds where it should.
        semantic: list[float] = list(zeros)
        if self._embedder is not None and self._matrix is not None:
            query_vec = self._embedder.embed([rw.semantic_text])[0]
            import numpy as np

            semantic = np.maximum(cosine_all(self._matrix, query_vec), 0.0).tolist()

        hints = set(rw.category_hints)
        hits = []
        for i, newsletter in enumerate(self._catalog.newsletters):
            # Region facet: when a region is chosen, restrict to it (e.g. "tech in
            # India" = India chip + "tech"). Newsletters carry an exact region tag.
            if region and newsletter.region != region:
                continue

            literal_norm = _normalize(literal, i, literal_top)
            expansion_norm = _normalize(expansion, i, expansion_top)
            prefix_norm = _normalize(prefix, i, prefix_top)
            sem = semantic[i]

            keyword_hit = literal_norm > 0
            # Expansion and prefix hits must QUALIFY a row, not merely score one
            # that qualified some other way — otherwise the lexicon can only
            # reorder results the old ranker already found, and "jordans", which
            # returns nothing at all today, would still return nothing.
            expansion_hit = expansion_norm > 0
            prefix_hit = prefix_norm > 0
            semantic_hit = sem >= self.SEMANTIC_FLOOR
            # An author-name match qualifies on its own — BM25 can zero out on
            # degenerate IDF, and a person's name may carry no semantic signal.
            author_kind = self._author_match(i, terms, resolved=rw.lexicon_tokens)
            author_hit = author_kind is not MatchKind.NONE
            # A name match qualifies on its own for the same reason an author one
            # does: someone typing a publication's name must find it even where
            # BM25 zeroes out on degenerate IDF.
            name_bonus = self._name_score(i, terms)
            name_hit = name_bonus > 0
            if not (
                keyword_hit
                or expansion_hit
                or prefix_hit
                or semantic_hit
                or author_hit
                or name_hit
            ):
                continue

            score = (
                self.BM25_WEIGHT * literal_norm
                + self.EXPANSION_WEIGHT * expansion_norm
                + self.PREFIX_WEIGHT * prefix_norm
                + self.SEMANTIC_WEIGHT * sem
                + self.AUTHORITY_WEIGHT * newsletter.pagerank
                + self.POPULARITY_WEIGHT * newsletter.popularity
            )
            # Down-weight partial multi-word coverage (keeps it, ranks it below a
            # full match). Author matches are intentional and exempt. Gated on
            # `keyword_hit`, so a row that qualified purely on expansion is never
            # penalised for lacking words the user did not type.
            if multiword and keyword_hit and not author_hit:
                coverage = self._term_coverage(i, significant) / len(significant)
                score *= 0.25 + 0.75 * coverage
            # The category nudge lands AFTER the coverage multiplier and only on
            # rows already in the candidate set: it reorders, it never admits.
            if hints and newsletter.category in hints:
                score += self.CATEGORY_HINT_WEIGHT
            # Priced by kind. A flat bonus for both is what let "maga" lead on
            # the author "Craftsmanship Magazine".
            if author_kind is MatchKind.EXACT:
                score += self.AUTHOR_WEIGHT
            elif author_kind is MatchKind.PREFIX:
                score += self.AUTHOR_PREFIX_WEIGHT
            # Lands beside the author bonus, and after the coverage multiplier
            # for the same reason: these are additive answers to "is this the
            # thing being named", not relevance to be scaled down again. Already
            # graded by coverage x completeness, so a partial name overlap is
            # priced small rather than exempted the way an author match is.
            if name_bonus:
                score += name_bonus
            hits.append(SearchHit(newsletter=newsletter, score=score))

        hits.sort(key=lambda h: h.score, reverse=True)
        return hits[:limit]
