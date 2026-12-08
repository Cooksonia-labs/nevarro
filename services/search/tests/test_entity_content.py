"""Content entity: graph edges (publication/creator → content), live capture from
Substack post items, and the /search content field."""

import time

import jwt
from fastapi.testclient import TestClient

from app.config import get_settings
from app.entities import Content, Creator, EntityGraph, EntityType, Publication
from app.entity_live import parse_entity_graph
from app.main import app

settings = get_settings()
client = TestClient(app)


# --- graph -------------------------------------------------------------------

def test_graph_links_content_to_publication_and_creator():
    g = EntityGraph()
    g.add_creator(Creator(id="codie-sanchez", name="Codie Sanchez"))
    g.add_publication(Publication(id="grow.com", title="Grow Getters", creator_id="codie-sanchez",
                                  creator_name="Codie Sanchez", domain="grow.com"))
    g.add_content(Content(id="grow.com/p/a", title="Older", publication_id="grow.com",
                          creator_id="codie-sanchez", published_at="2020-01-01"))
    g.add_content(Content(id="grow.com/p/b", title="Newer", publication_id="grow.com",
                          creator_id="codie-sanchez", published_at="2021-01-01"))
    assert [c.title for c in g.content_for_publication("grow.com")] == ["Newer", "Older"]
    assert [c.title for c in g.content_for_creator("codie-sanchez")] == ["Newer", "Older"]
    assert len(g) == 4  # creator + publication + 2 content


def test_graph_merge_folds_content():
    a = EntityGraph()
    b = EntityGraph()
    b.add_content(Content(id="x/p/1", title="Post", publication_id="x.com"))
    a.merge(b)
    assert "x/p/1" in a.content


def test_content_entity_type_and_search_text():
    c = Content(id="u", title="Deep Dive on AI", summary="about models", topics=("ai",))
    assert c.entity_type == EntityType.CONTENT
    assert "ai" in c.search_text and "AI" in c.search_text


# --- live capture ------------------------------------------------------------

PAYLOAD = {
    "items": [
        {"type": "post",
         "publication": {"id": 1, "subdomain": "grow", "name": "Grow Getters",
                         "author_name": "Codie Sanchez", "author_bio": "investor"},
         "post": {"title": "Picking Your Niche",
                  "canonical_url": "https://grow.substack.com/p/niche",
                  "truncated_body_text": "how to pick a niche",
                  "post_date": "2020-12-17T00:00:00Z"}},
    ],
}


def test_live_capture_extracts_content_linked_to_entities():
    g = parse_entity_graph(PAYLOAD)
    assert "https://grow.substack.com/p/niche" in g.content
    item = g.content["https://grow.substack.com/p/niche"]
    assert item.title == "Picking Your Niche"
    assert item.summary == "how to pick a niche"
    assert item.published_at == "2020-12-17T00:00:00Z"
    # linked to the publication + creator captured from the same item
    assert [c.title for c in g.content_for_creator("codie-sanchez")] == ["Picking Your Niche"]
    assert [c.title for c in g.content_for_publication("grow.substack.com")] == ["Picking Your Niche"]


def test_live_capture_skips_post_without_url_or_title():
    g = parse_entity_graph({"items": [{"type": "post",
                                       "publication": {"subdomain": "x", "name": "X"},
                                       "post": {"title": "", "canonical_url": ""}}]})
    assert not g.content


# --- endpoint ----------------------------------------------------------------

def test_search_response_carries_content_field():
    token = jwt.encode({"userId": "u1", "iat": int(time.time())}, settings.jwt_secret, "HS256")
    client.cookies.set(settings.session_cookie_name, token)
    body = client.get("/search", params={"q": "Ben Thompson"}).json()
    # live off in tests → catalog has no content, but the field is present + valid.
    for r in body["results"]:
        assert "content" in r and isinstance(r["content"], list)
