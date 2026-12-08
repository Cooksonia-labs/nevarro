from app.catalog import Catalog, Newsletter, load_seed_catalog
from app.search import NewsletterSearchIndex, tokenize


def test_seed_catalog_loads():
    catalog = load_seed_catalog()
    assert len(catalog) >= 20
    # Domains are unique (they're the ids).
    ids = [n.id for n in catalog.newsletters]
    assert len(ids) == len(set(ids))


def test_catalog_is_broad():
    """The curated catalog is deep enough that a popular topic surfaces dozens,
    not a handful — a query like "ai" used to bottom out around a dozen."""
    catalog = load_seed_catalog()
    assert len(catalog) >= 200
    ai = sum(1 for n in catalog.newsletters if n.category == "ai")
    assert ai >= 25, f"expected a deep AI shelf, got {ai}"
    hits = NewsletterSearchIndex(catalog).search("ai", limit=100)
    assert len(hits) >= 25, f"'ai' should surface a broad set, got {len(hits)}"


def test_founding_year_loads_when_present():
    """`founded` rides through from the seed so the discovery hover-card can show
    when a newsletter launched; it's optional and empty when unknown."""
    catalog = load_seed_catalog()
    dated = [n for n in catalog.newsletters if n.founded]
    assert len(dated) >= 50
    strat = catalog.by_id("stratechery.com")
    assert strat is not None and strat.founded == "2013"


def test_keyword_search_finds_relevant_newsletter():
    index = NewsletterSearchIndex(load_seed_catalog())
    hits = index.search("react")
    assert hits, "expected at least one hit for 'react'"
    assert hits[0].newsletter.name == "React Newsletter"


def test_search_ranks_by_relevance():
    index = NewsletterSearchIndex(load_seed_catalog())
    hits = index.search("AI deep learning")
    names = [h.newsletter.name for h in hits]
    # Both AI newsletters should surface for an AI query.
    assert "The Batch" in names or "Import AI" in names


def test_empty_query_returns_nothing():
    index = NewsletterSearchIndex(load_seed_catalog())
    assert index.search("") == []
    assert index.search("   ") == []


def test_no_match_returns_nothing():
    index = NewsletterSearchIndex(load_seed_catalog())
    assert index.search("zzzznotanewsletterquery") == []


def test_empty_catalog_is_safe():
    index = NewsletterSearchIndex(Catalog(newsletters=[]))
    assert index.search("anything") == []


def test_pagerank_breaks_ties():
    # Two newsletters match the query identically; the higher-authority one ranks
    # first. A third, unrelated entry keeps the matched term's IDF positive (BM25
    # degenerates when a term appears in every document of a tiny corpus).
    a = Newsletter("Alpha", "alpha.com", "x", "p", "tech", "quantum computing weekly", pagerank=0.0)
    b = Newsletter("Beta", "beta.com", "x", "p", "tech", "quantum computing weekly", pagerank=1.0)
    distractor = Newsletter("Gamma", "gamma.com", "x", "p", "food", "cooking recipes", pagerank=0.0)
    index = NewsletterSearchIndex(Catalog(newsletters=[a, b, distractor]))
    hits = index.search("quantum computing")
    assert len(hits) == 2  # the food newsletter does not match
    assert hits[0].newsletter.name == "Beta"


def test_tokenize_lowercases_and_splits():
    assert tokenize("React.js & CSS!") == ["react", "js", "css"]


# --- Region-aware queries -----------------------------------------------------
# Region names aren't in the BM25 text; region words typed into the query are
# extracted and applied as the facet (the suggested-search chips rely on this).


def test_extract_region_single_word():
    from app.search import extract_region

    assert extract_region(["canadian", "tech"]) == ("Canada", ["tech"])
    assert extract_region(["tech"]) == (None, ["tech"])


def test_extract_region_two_word_phrase():
    from app.search import extract_region

    assert extract_region(["southeast", "asia", "tech"]) == ("Southeast Asia", ["tech"])
    assert extract_region(["middle", "east"]) == ("Middle East", [])


def test_region_word_in_query_applies_the_facet():
    index = NewsletterSearchIndex(load_seed_catalog())
    hits = index.search("canadian")
    assert hits, "expected the Canada shelf"
    assert all(h.newsletter.region == "Canada" for h in hits)


def test_natural_language_region_chip_query():
    # The exact wording of the discover suggested-search chip.
    index = NewsletterSearchIndex(load_seed_catalog())
    hits = index.search("popular canadian newsletters")
    assert hits, "expected the Canada shelf"
    assert all(h.newsletter.region == "Canada" for h in hits)


def test_region_word_combines_with_topic_terms():
    index = NewsletterSearchIndex(load_seed_catalog())
    hits = index.search("indian startups")
    assert hits, "expected Indian startup newsletters"
    assert all(h.newsletter.region == "India" for h in hits)
    assert any(h.newsletter.category == "startups" for h in hits)


def test_explicit_region_parameter_beats_query_words():
    index = NewsletterSearchIndex(load_seed_catalog())
    hits = index.search("canadian business", region="India")
    assert hits
    assert all(h.newsletter.region == "India" for h in hits)


def test_filler_only_query_browses_by_readership():
    index = NewsletterSearchIndex(load_seed_catalog())
    hits = index.search("popular newsletters", limit=5)
    assert len(hits) == 5
    # Ranked by readership + authority: the top hit is a genuinely big one.
    assert hits[0].newsletter.subscribers >= hits[-1].newsletter.subscribers


def test_multiword_partial_match_is_down_ranked_not_dropped():
    # A full two-word match must outrank a *more popular* newsletter that only
    # matches one common word (the "street photography -> Money Stuff via 'street'"
    # bug) — but the partial match is kept, so coverage never regresses.
    fillers = [
        Newsletter(f"Filler{i}", f"f{i}.example", "x", "p", "misc", f"topic number {i} notes")
        for i in range(8)
    ]
    pop = Newsletter("PopFinance", "pop.example", "x", "p", "finance",
                     "wall street markets and deals", subscribers=999_999, pagerank=0.8)
    photo = Newsletter("PhotoZine", "photo.example", "x", "p", "photography",
                       "street photography gear and tips", pagerank=0.2)
    idx = NewsletterSearchIndex(Catalog(newsletters=[*fillers, pop, photo]))
    names = [h.newsletter.name for h in idx.search("street photography")]
    assert "PhotoZine" in names and "PopFinance" in names  # both kept (coverage)
    assert names.index("PhotoZine") < names.index("PopFinance")  # full match ranks higher


def test_single_word_query_keeps_prefix_search_as_you_type():
    # The multi-word down-weighting doesn't touch single terms — prefix expansion
    # (search-as-you-type) still works: "fin" finds finance titles on the seed.
    idx = NewsletterSearchIndex(load_seed_catalog())
    assert idx.search("fin")
