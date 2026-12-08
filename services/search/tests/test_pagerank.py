import math

from app.catalog import load_seed_catalog
from app.citations import apply_pagerank, load_seed_edges
from app.pagerank import normalized_pagerank, pagerank


def test_scores_sum_to_one():
    nodes = ["a", "b", "c"]
    edges = [("a", "b"), ("b", "c"), ("c", "a")]
    scores = pagerank(nodes, edges)
    assert math.isclose(sum(scores.values()), 1.0, abs_tol=1e-6)


def test_more_cited_ranks_higher():
    # Everyone links to "hub"; hub links back to one. hub should dominate.
    nodes = ["hub", "a", "b", "c"]
    edges = [("a", "hub"), ("b", "hub"), ("c", "hub"), ("hub", "a")]
    scores = pagerank(nodes, edges)
    assert scores["hub"] == max(scores.values())
    assert scores["hub"] > scores["a"]


def test_authority_flows_from_authority():
    # b is cited only by the highly-cited hub; c is cited only by a leaf.
    # b should outrank c because its single citation carries more weight.
    nodes = ["hub", "leaf", "x", "y", "b", "c"]
    edges = [
        ("x", "hub"),
        ("y", "hub"),
        ("hub", "b"),
        ("leaf", "c"),
    ]
    scores = pagerank(nodes, edges)
    assert scores["b"] > scores["c"]


def test_empty_graph():
    assert pagerank([], []) == {}
    assert normalized_pagerank([], []) == {}


def test_no_edges_uniform():
    scores = pagerank(["a", "b"], [])
    assert math.isclose(scores["a"], scores["b"], abs_tol=1e-9)


def test_normalized_tops_at_one():
    nodes = ["hub", "a", "b"]
    edges = [("a", "hub"), ("b", "hub")]
    norm = normalized_pagerank(nodes, edges)
    assert math.isclose(max(norm.values()), 1.0, abs_tol=1e-9)
    assert all(0.0 <= v <= 1.0 for v in norm.values())


def test_self_loops_and_external_edges_ignored():
    nodes = ["a", "b"]
    edges = [("a", "a"), ("a", "external.com"), ("a", "b")]
    scores = pagerank(nodes, edges)
    # Only a->b counts; b gains authority from a.
    assert scores["b"] > 0


def test_seed_citation_graph_authority_is_meaningful():
    catalog = apply_pagerank(load_seed_catalog())
    by_domain = {n.domain: n.pagerank for n in catalog.newsletters}
    ranked = sorted(by_domain, key=by_domain.get, reverse=True)

    # Normalized: top is 1.0, everything in [0, 1].
    assert math.isclose(max(by_domain.values()), 1.0, abs_tol=1e-9)
    assert all(0.0 <= v <= 1.0 for v in by_domain.values())

    # A heavily-cited newsletter lands in the upper tier...
    assert ranked.index("stratechery.com") < len(ranked) // 4
    # ...and far above one that nobody cites.
    assert by_domain["stratechery.com"] > by_domain["defector.com"]


def test_seed_edges_skip_comment_key():
    edges = load_seed_edges()
    assert edges
    assert all(not src.startswith("_") for src, _ in edges)
