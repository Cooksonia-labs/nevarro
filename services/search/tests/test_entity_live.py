"""Rich live entity capture: parse the Substack top/search payload into creators
(with bio + photo + social) and publications. Injected fetch — no network."""

from app.entity_live import clear_cache, live_entity_graph, parse_entity_graph

# Mirrors the real payload: a publication carries author bio/photo; the
# profileSearchResults profile carries the canonical name + social links.
PAYLOAD = {
    "items": [
        {"type": "post", "publication": {
            "id": 1, "subdomain": "contrarian", "custom_domain": "contrarian.com",
            "name": "Contrarian Thinking", "hero_text": "business ideas",
            "freeSubscriberCount": 5000, "author_name": "Codie Sanchez",
            "author_bio": "Contrarian investor", "author_photo_url": "https://img/codie.jpg"}},
        {"type": "profileSearchResults", "results": [
            {"name": "Codie Sanchez", "bio": "Buys boring businesses",
             "photo_url": "https://img/codie2.jpg",
             "userLinks": [{"type": "website", "url": "https://codiesanchez.com"}],
             "twitterAccount": {"screen_name": "Codie_Sanchez"}}]},
    ],
    "nextCursor": None,
}


def test_parse_captures_rich_creator_and_linked_publication():
    g = parse_entity_graph(PAYLOAD)
    assert set(g.creators) == {"codie-sanchez"}
    c = g.creators["codie-sanchez"]
    assert c.description  # a bio was captured (not just a name)
    assert c.image.startswith("https://img/")
    socials = dict(c.social)
    assert socials.get("twitter") == "https://x.com/Codie_Sanchez"
    assert socials.get("website") == "https://codiesanchez.com"
    # publication linked to the creator
    pub = g.publications["contrarian.com"]
    assert pub.creator_id == "codie-sanchez" and pub.subscribers == 5000
    assert [p.id for p in g.publications_for_creator("codie-sanchez")] == ["contrarian.com"]


def test_parse_merges_pub_and_profile_records_of_same_creator():
    # bio comes from the publication, social from the profile — one merged creator.
    c = parse_entity_graph(PAYLOAD).creators["codie-sanchez"]
    assert c.description and c.social  # both filled from the two sources


def test_live_entity_graph_paginates_and_caches():
    clear_cache()
    calls = {"n": 0}

    def fetch(url):
        calls["n"] += 1
        return PAYLOAD  # nextCursor is None → one page

    g = live_entity_graph("codie sanchez", fetch=fetch)
    assert "codie-sanchez" in g.creators
    assert calls["n"] == 1
    # cached
    g2 = live_entity_graph("codie sanchez", fetch=fetch)
    assert calls["n"] == 1 and "codie-sanchez" in g2.creators


def test_live_entity_graph_empty_query():
    assert len(live_entity_graph("")) == 0


def test_parse_publication_without_author_still_captured():
    payload = {"items": [{"publication": {
        "id": 9, "subdomain": "staff", "name": "Staff Letter", "freeSubscriberCount": 10}}]}
    g = parse_entity_graph(payload)
    assert "staff.substack.com" in g.publications
    assert not g.creators  # no author → no creator, but the publication is kept


# --- the wall-clock budget ----------------------------------------------------


def _deep_payload(page: int) -> dict:
    """A page of two fresh publications that always carries a cursor."""
    return {
        "items": [
            {"type": "post", "publication": {
                "id": page * 2 + i, "subdomain": f"pub{page * 2 + i}",
                "name": f"Pub {page * 2 + i}"}}
            for i in range(2)
        ],
        "nextCursor": f"CUR{page + 1}",
    }


def test_wall_clock_budget_stops_the_entity_walk_before_max_pages():
    """The walk must stop on the clock, not only on the page cap.

    This leg had no budget at all: it called `iter_search_pages` with no fetcher,
    so it fell through to the unbudgeted default and its only bound was
    `max_pages` (15 in production) times the 8s hard per-page ceiling — up to two
    minutes holding a `/search` request, while the identical walk in
    `live_discovery` gave up after three.
    """
    clear_cache()
    clock = {"t": 0.0}
    calls = []

    def now():
        return clock["t"]

    def slow(url):
        calls.append(url)
        clock["t"] += 2.0
        return _deep_payload(len(calls) - 1)

    graph = live_entity_graph(
        "finance", limit=500, max_pages=10, fetch=slow, now=now, budget_s=5.0
    )

    assert len(calls) == 3, "the walk ran past its budget"
    assert len(graph.publications) == 6  # what the three pages that fit returned


def test_a_spent_budget_still_returns_what_it_has():
    """Running out of budget truncates the graph; it must not discard it."""
    clear_cache()
    clock = {"t": 0.0}

    def now():
        return clock["t"]

    def slow(url):
        clock["t"] += 10.0
        return _deep_payload(0)

    graph = live_entity_graph(
        "finance", limit=500, max_pages=10, fetch=slow, now=now, budget_s=1.0
    )
    assert len(graph.publications) == 2


# --- the cache rule -----------------------------------------------------------


def test_a_leg_that_landed_nothing_is_never_cached():
    """`iter_search_pages` swallows a fetch failure and just stops yielding, so a
    timeout on page one is indistinguishable here from a genuine no-match. This
    cached both — for ten minutes — turning one transient 429 into ten minutes of
    "this creator does not exist" for every later searcher.
    """
    clear_cache()
    attempts = {"n": 0}

    def failing(url):
        attempts["n"] += 1
        raise RuntimeError("upstream refused")

    assert len(live_entity_graph("codie sanchez", fetch=failing)) == 0
    assert attempts["n"] == 1

    # The next caller must get a real attempt, not a cached emptiness.
    def working(url):
        attempts["n"] += 1
        return PAYLOAD

    graph = live_entity_graph("codie sanchez", fetch=working)
    assert attempts["n"] == 2, "the failed leg was cached and suppressed the retry"
    assert "codie-sanchez" in graph.creators


def test_a_successful_leg_is_still_cached():
    """The rule must not have thrown the cache out with the failures."""
    clear_cache()
    calls = {"n": 0}

    def fetch(url):
        calls["n"] += 1
        return PAYLOAD

    live_entity_graph("codie sanchez", fetch=fetch)
    live_entity_graph("codie sanchez", fetch=fetch)
    assert calls["n"] == 1
