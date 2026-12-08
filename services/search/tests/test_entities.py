"""Entity foundation: model + graph, catalog backfill, intent, entity index."""

from app.catalog import Catalog, Newsletter
from app.entities import Creator, EntityGraph, EntityType, Publication, slugify
from app.entity_backfill import build_entity_graph
from app.entity_index import EntitySearchIndex
from app.intent import Intent, classify_intent


def _nl(name, domain, author="", category="uncategorized", description="", keywords=()):
    return Newsletter(
        name=name, domain=domain, signup_url=f"https://{domain}/", provider="substack",
        category=category, description=description, author=author, keywords=tuple(keywords),
    )


def test_slugify():
    assert slugify("Codie Sanchez") == "codie-sanchez"
    assert slugify("  Matt   Levine!! ") == "matt-levine"


# --- graph -------------------------------------------------------------------

def test_graph_links_publications_to_creators():
    g = EntityGraph()
    g.add_creator(Creator(id="codie-sanchez", name="Codie Sanchez", topics=("business",)))
    g.add_publication(Publication(id="contrarian.com", title="Contrarian Thinking",
                                  creator_id="codie-sanchez", creator_name="Codie Sanchez",
                                  domain="contrarian.com", subscribers=100))
    g.add_publication(Publication(id="second.com", title="Second", creator_id="codie-sanchez",
                                  creator_name="Codie Sanchez", domain="second.com", subscribers=500))
    pubs = g.publications_for_creator("codie-sanchez")
    assert [p.id for p in pubs] == ["second.com", "contrarian.com"]  # sorted by subscribers
    assert g.creator_for_publication("contrarian.com").name == "Codie Sanchez"


def test_graph_related_creators_by_shared_topics():
    g = EntityGraph()
    g.add_creator(Creator(id="a", name="A", topics=("ai", "robotics")))
    g.add_creator(Creator(id="b", name="B", topics=("ai", "robotics", "space")))  # 2 shared
    g.add_creator(Creator(id="c", name="C", topics=("ai",)))  # 1 shared
    g.add_creator(Creator(id="d", name="D", topics=("cooking",)))  # 0 shared
    related = g.related_creators("a", limit=5)
    assert [c.id for c in related] == ["b", "c"]  # d excluded, b before c (more overlap)


def test_graph_add_creator_merges_and_enriches():
    g = EntityGraph()
    g.add_creator(Creator(id="x", name="X", topics=("ai",)))
    g.add_creator(Creator(id="x", name="X", description="AI researcher", topics=("robotics",),
                          social=(("twitter", "https://x.com/x"),)))
    merged = g.creators["x"]
    assert merged.description == "AI researcher"
    assert set(merged.topics) == {"ai", "robotics"}
    assert merged.social == (("twitter", "https://x.com/x"),)


def test_graph_merge_folds_in_another_graph():
    a = EntityGraph()
    a.add_publication(Publication(id="a.com", title="A", domain="a.com"))
    b = EntityGraph()
    b.add_creator(Creator(id="c", name="C"))
    b.add_publication(Publication(id="b.com", title="B", creator_id="c", domain="b.com"))
    a.merge(b)
    assert set(a.publications) == {"a.com", "b.com"}
    assert "c" in a.creators


# --- backfill ----------------------------------------------------------------

def test_build_entity_graph_from_catalog():
    catalog = Catalog(newsletters=[
        _nl("Money Stuff", "money.com", author="Matt Levine", category="finance"),
        _nl("The Diff", "thediff.co", author="Byrne Hobart", category="finance",
            keywords=("investing",)),
        _nl("Staff Letter", "staff.com"),  # no author -> publication only
    ])
    g = build_entity_graph(catalog)
    assert set(g.publications) == {"money.com", "thediff.co", "staff.com"}
    assert set(g.creators) == {"matt-levine", "byrne-hobart"}  # staff has no creator
    diff = g.publications["thediff.co"]
    assert diff.creator_id == "byrne-hobart"
    assert "finance" in diff.topics and "investing" in diff.topics
    assert [p.id for p in g.publications_for_creator("matt-levine")] == ["money.com"]


# --- intent ------------------------------------------------------------------

def test_classify_intent():
    assert classify_intent("Codie Sanchez") == Intent.CREATOR
    assert classify_intent("Andrew Huberman") == Intent.CREATOR
    assert classify_intent("best AI newsletter") == Intent.PUBLICATION
    assert classify_intent("The Diff podcast") == Intent.PUBLICATION
    assert classify_intent("artificial") == Intent.GENERIC  # not a known topic word
    assert classify_intent("ai") == Intent.TOPIC
    assert classify_intent("robotics") == Intent.TOPIC
    assert classify_intent("") == Intent.GENERIC


# --- entity index ------------------------------------------------------------

def _index():
    g = EntityGraph()
    g.add_creator(Creator(id="codie-sanchez", name="Codie Sanchez",
                          description="Contrarian investing and small business", topics=("business",)))
    g.add_publication(Publication(id="contrarian.com", title="Contrarian Thinking",
                                  creator_id="codie-sanchez", creator_name="Codie Sanchez",
                                  domain="contrarian.com", description="business and investing",
                                  topics=("business",), subscribers=1000))
    g.add_publication(Publication(id="money.com", title="Money Stuff", creator_name="Matt Levine",
                                  domain="money.com", description="finance and markets",
                                  topics=("finance",)))
    # Distractors so BM25 IDF is well-behaved (a term in a name is rare across the
    # corpus — mirrors a real graph of hundreds of entities, not a 3-doc toy).
    distractors = [
        ("astro-gardener", "Astro Gardener", "gardening tips and soil science", "gardening"),
        ("chef-lin", "Chef Lin", "recipes and cooking techniques", "cooking"),
        ("racer-x", "Racer X", "motorsport and formula racing", "sports"),
        ("pixel-pete", "Pixel Pete", "indie game development", "gaming"),
        ("nova-sky", "Nova Sky", "astronomy and deep space", "space"),
        ("brush-anna", "Brush Anna", "watercolor and fine art", "art"),
        ("trail-tom", "Trail Tom", "hiking and the outdoors", "travel"),
        ("synth-sam", "Synth Sam", "electronic music production", "music"),
    ]
    for cid, name, desc, topic in distractors:
        g.add_creator(Creator(id=cid, name=name, description=desc, topics=(topic,)))
        g.add_publication(Publication(id=f"{cid}.com", title=name, creator_id=cid, creator_name=name,
                                      domain=f"{cid}.com", description=desc, topics=(topic,)))
    return EntitySearchIndex(g)


def test_entity_index_returns_typed_hits():
    hits = _index().search("codie sanchez", intent=Intent.CREATOR)
    assert hits, "should find the creator"
    top = hits[0]
    assert top.entity_type == EntityType.CREATOR
    assert top.entity.name == "Codie Sanchez"


def test_entity_index_creator_intent_ranks_person_first():
    idx = _index()
    # "contrarian" matches BOTH the creator (description) and the publication (title).
    creator_first = idx.search("contrarian", intent=Intent.CREATOR)
    pub_first = idx.search("contrarian", intent=Intent.PUBLICATION)
    assert creator_first[0].entity_type == EntityType.CREATOR
    assert pub_first[0].entity_type == EntityType.PUBLICATION


def test_entity_index_prefix_expansion():
    # "codi" (mid-typing) should still find "Codie".
    hits = _index().search("codi", intent=Intent.CREATOR)
    assert any(h.entity.name == "Codie Sanchez" for h in hits)


def test_entity_index_empty_query():
    assert _index().search("") == []
