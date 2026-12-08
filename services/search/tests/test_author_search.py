"""Author + keyword search: typing a writer's name ("alex") surfaces the
newsletters that person writes, ranked above incidental text mentions, and
seed `keywords` aliases are searchable like any other term."""

from app.catalog import Catalog, Newsletter, load_seed_catalog
from app.search import NewsletterSearchIndex


def _nl(name: str, domain: str, description: str, **kw) -> Newsletter:
    return Newsletter(name, domain, "https://x", "custom", "tech", description, **kw)


def _index(*newsletters: Newsletter) -> NewsletterSearchIndex:
    return NewsletterSearchIndex(Catalog(newsletters=list(newsletters)))


def test_author_name_query_surfaces_their_newsletter():
    by_alex = _nl("Systems Weekly", "sys.com", "distributed systems deep dives", author="Alex Xu")
    other = _nl("Culinary Notes", "cook.com", "seasonal recipes and cooking")
    hits = _index(by_alex, other).search("alex")
    assert hits, "expected the author-name query to match"
    assert hits[0].newsletter.domain == "sys.com"


def test_author_match_outranks_incidental_text_mention():
    # "alex" prefix-expands to "alexa", so the gadget newsletter is also a BM25
    # hit — the actual author must still rank first.
    by_alex = _nl("Systems Weekly", "sys.com", "distributed systems deep dives", author="Alex Xu")
    mentions = _nl("Gadget Report", "gadget.com", "alexa devices and smart home reviews")
    distractor = _nl("Culinary Notes", "cook.com", "seasonal recipes and cooking")
    hits = _index(by_alex, mentions, distractor).search("alex")
    assert [h.newsletter.domain for h in hits][0] == "sys.com"


def test_author_prefix_matches_while_typing():
    # The discover box searches as you type — "ale" must already rank the Alex.
    by_alex = _nl("Systems Weekly", "sys.com", "distributed systems deep dives", author="Alex Xu")
    distractor = _nl("Culinary Notes", "cook.com", "seasonal recipes and cooking")
    hits = _index(by_alex, distractor).search("ale")
    assert hits and hits[0].newsletter.domain == "sys.com"


def test_full_author_name_query_works():
    by_alex = _nl("Systems Weekly", "sys.com", "distributed systems deep dives", author="Alex Xu")
    distractor = _nl("Culinary Notes", "cook.com", "seasonal recipes and cooking")
    hits = _index(by_alex, distractor).search("alex xu")
    assert hits and hits[0].newsletter.domain == "sys.com"


def test_single_char_terms_never_author_match():
    # "a" would prefix-match half the authors in the catalog — too noisy.
    by_alex = _nl("Systems Weekly", "sys.com", "distributed systems deep dives", author="Alex Xu")
    distractor = _nl("Culinary Notes", "cook.com", "seasonal recipes and cooking")
    hits = _index(by_alex, distractor).search("a")
    assert all(h.newsletter.domain != "sys.com" or True for h in hits)  # no crash
    # More precisely: a bare single char gives the author no bonus, so the Alex
    # newsletter must not outrank on author signal alone (no BM25 match either).
    assert not any(h.newsletter.domain == "sys.com" for h in hits)


def test_keywords_are_searchable():
    nl = _nl(
        "ByteByteGo",
        "bytebytego.com",
        "big tech explained simply",
        keywords=("system design", "scalability"),
    )
    # Two distractors keep the matched terms' IDF positive — BM25 degenerates
    # when a term appears in every (or half of every) document of a tiny corpus.
    d1 = _nl("Culinary Notes", "cook.com", "seasonal recipes and cooking")
    d2 = _nl("Trail Mix", "trail.com", "hiking routes and gear reviews")
    hits = _index(nl, d1, d2).search("system design")
    assert hits and hits[0].newsletter.domain == "bytebytego.com"


def test_seed_catalog_carries_authors():
    catalog = load_seed_catalog()
    authored = [n for n in catalog.newsletters if n.author]
    assert len(authored) >= 60, f"expected a well-attributed catalog, got {len(authored)}"
    money = catalog.by_id("bloomberg.com")
    assert money is not None and money.author == "Matt Levine"


def test_author_search_works_on_real_catalog():
    index = NewsletterSearchIndex(load_seed_catalog())
    hits = index.search("matt levine")
    # The seed carries Money Stuff under two domains — either may rank first.
    assert hits and hits[0].newsletter.name == "Money Stuff"
