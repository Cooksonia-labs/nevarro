"""Splitting a free-text credit line into individual creators.

A co-written publication arrives as one string ("Adam Stacoviak, Jerod Santo").
Slugifying it whole minted a creator named after both people.
"""

from app.catalog import Catalog, Newsletter
from app.entity_backfill import build_entity_graph, split_authors


def _nl(name, domain, author="", subscribers=0):
    return Newsletter(
        name=name, domain=domain, signup_url=f"https://{domain}/", provider="substack",
        category="tech", description="", author=author, subscribers=subscribers,
    )


# --- splitting a credit line ---

def test_split_authors_separates_a_joined_credit_line():
    assert split_authors("Adam Stacoviak, Jerod Santo") == ["Adam Stacoviak", "Jerod Santo"]
    assert split_authors("Arvind Narayanan and Sayash Kapoor") == [
        "Arvind Narayanan",
        "Sayash Kapoor",
    ]
    assert split_authors("Ben & Jerry") == ["Ben", "Jerry"]


def test_split_authors_leaves_a_single_byline_alone():
    assert split_authors("Matt Levine") == ["Matt Levine"]
    assert split_authors("The Economist") == ["The Economist"]


def test_split_authors_handles_absent_and_junk():
    assert split_authors("") == []
    assert split_authors(None) == []
    assert split_authors(" , , ") == []  # nothing slugifiable survives


def test_split_authors_dedupes_a_repeated_name():
    assert split_authors("Ann, Ann") == ["Ann"]


# --- the graph edges ---------------------------------------------------------

def test_co_written_publication_links_to_every_author():
    graph = build_entity_graph(Catalog([_nl("Changelog", "changelog.com",
                                            author="Adam Stacoviak, Jerod Santo",
                                            subscribers=900)]))
    assert "adam-stacoviak" in graph.creators
    assert "jerod-santo" in graph.creators
    # the joined-name creator must not exist
    assert "adam-stacoviak-jerod-santo" not in graph.creators
    for cid in ("adam-stacoviak", "jerod-santo"):
        assert [p.id for p in graph.publications_for_creator(cid)] == ["changelog.com"]
        # a co-author is credited the publication's full readership, not a share
        assert graph.creator_reach(cid) == 900


def test_publication_creator_id_names_the_primary_author():
    graph = build_entity_graph(Catalog([_nl("Changelog", "changelog.com",
                                            author="Adam Stacoviak, Jerod Santo")]))
    assert graph.creator_for_publication("changelog.com").id == "adam-stacoviak"
