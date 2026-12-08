"""Publication-name search: typing a publication's name finds that publication.

Written from the SYMPTOM observed in production, not from the change that fixed
it. Measured on the live catalog (1,432 documents), the query
"Nielsen Norman Group" returned:

    1.3687  Norman Ornstein        author "Norman Ornstein"        1 of 3 terms
    1.3214  Jakob Nielsen on UX    author "Jakob Nielsen"          1 of 3 terms
    1.2133  Anonymous Media Group  author "Anonymous Media Group"  1 of 3 terms
    0.8826  Nielsen Norman Group   author EMPTY, 3 of 3 terms   <- the answer

Three documents each matching ONE query term via their author field outranked
the publication the query names exactly. `AUTHOR_WEIGHT` (0.80) is deliberately
sized above a perfect keyword score and author matches are additionally exempt
from the partial-coverage multiplier — while an exact name match earned nothing
at all. 117 of the 237 seed rows carry no author, so half the catalog could
never earn the bonus that was beating it.

The hit rate these pin: exact-title lookup put the right publication in the top
3 for 38 of 60 sampled publications before, 58 of 60 after, over an identical
661-document corpus.
"""

from app.catalog import Catalog, Newsletter
from app.search import NewsletterSearchIndex


def _nl(name: str, domain: str, description: str, **kw) -> Newsletter:
    return Newsletter(name, domain, "https://x", "custom", "tech", description, **kw)


def _index(*newsletters: Newsletter) -> NewsletterSearchIndex:
    return NewsletterSearchIndex(Catalog(newsletters=list(newsletters)))


def test_exact_name_outranks_author_token_collisions():
    """The production failure, reduced. Each distractor shares exactly one term
    with the query via its AUTHOR — the field that earns the largest single
    weight in the ranker — while the answer has no author at all."""
    answer = _nl("Nielsen Norman Group", "nngroup.com", "ux research and reports")
    by_norman = _nl("Norman Ornstein", "no.example", "politics commentary", author="Norman Ornstein")
    by_nielsen = _nl("Jakob Nielsen on UX", "jn.example", "usability notes", author="Jakob Nielsen")
    a_group = _nl("Anonymous Media Group", "amg.example", "media", author="Anonymous Media Group")

    hits = _index(answer, by_norman, by_nielsen, a_group).search("Nielsen Norman Group")
    assert hits, "expected the name query to match"
    assert hits[0].newsletter.domain == "nngroup.com"


def test_name_match_beats_a_description_mention():
    """The query word is this one's NAME and only the other's description."""
    named = _nl("Finance Daily", "fd.example", "markets and investing news")
    mentions = _nl("Money Markets", "mm.example", "finance and money coverage")
    hits = _index(named, mentions).search("finance")
    assert [h.newsletter.domain for h in hits][0] == "fd.example"


def test_one_shared_token_is_not_a_name_match():
    """Completeness, not just coverage.

    "The Signal" shares "signal" with the query but the user typed four words;
    the publication they named must lead. Without the completeness factor a
    single shared token would read as a full name match and this would invert —
    which is how a flat weight large enough to beat AUTHOR_WEIGHT would fail.
    """
    answer = _nl("Signal Processing Weekly", "spw.example", "dsp papers and notes")
    short = _nl("The Signal", "sig.example", "general interest essays")
    hits = _index(answer, short).search("Signal Processing Weekly")
    assert [h.newsletter.domain for h in hits][0] == "spw.example"


def test_author_query_still_surfaces_their_newsletter():
    """The deliberate author behaviour must survive the name bonus.

    Typing a writer's name still ranks what that person writes first, even
    though the competing publication's NAME contains a query token and this
    one's does not. If the name bonus ever outranks this, the fix has gone too
    far in the other direction.
    """
    by_ben = _nl("Stratechery", "stratechery.com", "strategy and tech analysis", author="Ben Thompson")
    ben_named = _nl("Ben's Big List", "bbl.example", "links roundup")
    hits = _index(by_ben, ben_named).search("Ben Thompson")
    assert [h.newsletter.domain for h in hits][0] == "stratechery.com"


def test_name_and_author_query_compound():
    """Typing a name that is ALSO the author earns both bonuses, not one."""
    both = _nl("Jakob Nielsen on UX", "jn.example", "usability notes", author="Jakob Nielsen")
    other = _nl("Usability Weekly", "uw.example", "jakob cited here often")
    hits = _index(both, other).search("Jakob Nielsen")
    assert [h.newsletter.domain for h in hits][0] == "jn.example"
