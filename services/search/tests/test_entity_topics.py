"""Topic as a first-class entity: graph topic edges, catalog derivation, and the
/topics + /topics/{slug} hub endpoints."""

import time

import jwt
from fastapi.testclient import TestClient

from app.catalog import Catalog, Newsletter
from app.config import get_settings
from app.entities import Creator, EntityGraph, EntityType, Publication, Topic
from app.entity_backfill import build_entity_graph
from app.main import app

settings = get_settings()
client = TestClient(app)


def _nl(name, domain, author="", category="uncategorized", keywords=()):
    return Newsletter(name=name, domain=domain, signup_url=f"https://{domain}/", provider="substack",
                      category=category, description="", author=author, keywords=tuple(keywords))


# --- graph -------------------------------------------------------------------

def test_topics_become_nodes_with_entity_edges():
    g = EntityGraph()
    g.add_creator(Creator(id="matt-levine", name="Matt Levine", topics=("finance",)))
    g.add_publication(Publication(id="money.com", title="Money Stuff", creator_id="matt-levine",
                                  domain="money.com", topics=("finance",), subscribers=5000))
    g.add_publication(Publication(id="thediff.co", title="The Diff", domain="thediff.co",
                                  topics=("finance", "tech"), subscribers=2000))
    assert set(g.topics) == {"finance", "tech"}
    assert g.topics["finance"].entity_type == EntityType.TOPIC
    assert [c.name for c in g.creators_for_topic("finance")] == ["Matt Levine"]
    # publications sorted by subscribers
    assert [p.id for p in g.publications_for_topic("finance")] == ["money.com", "thediff.co"]


def test_topic_counts_busiest_first():
    g = EntityGraph()
    g.add_publication(Publication(id="a.com", title="A", domain="a.com", topics=("ai", "tech")))
    g.add_publication(Publication(id="b.com", title="B", domain="b.com", topics=("ai",)))
    counts = dict((t.id, n) for t, n in g.topic_counts())
    assert counts["ai"] == 2 and counts["tech"] == 1
    assert g.topic_counts()[0][0].id == "ai"  # busiest leads


def test_len_includes_topics():
    g = EntityGraph()
    g.add_publication(Publication(id="a.com", title="A", domain="a.com", topics=("ai",)))
    assert len(g) == 2  # 1 publication + 1 topic


def test_backfill_derives_topics_from_catalog():
    g = build_entity_graph(Catalog(newsletters=[
        _nl("Money Stuff", "money.com", author="Matt Levine", category="finance"),
        _nl("The Diff", "thediff.co", author="Byrne Hobart", category="finance",
            keywords=("investing",)),
    ]))
    assert "finance" in g.topics and "investing" in g.topics
    assert len(g.publications_for_topic("finance")) == 2


# --- endpoints ---------------------------------------------------------------

def _auth():
    token = jwt.encode({"userId": "u1", "iat": int(time.time())}, settings.jwt_secret, "HS256")
    client.cookies.set(settings.session_cookie_name, token)


def test_topics_endpoint_requires_session():
    client.cookies.clear()
    assert client.get("/topics").status_code == 401


def test_topics_endpoint_lists_topics():
    _auth()
    body = client.get("/topics").json()
    assert isinstance(body, list) and len(body) > 0
    assert all({"slug", "name", "count"} <= set(t) for t in body)
    # busiest first
    counts = [t["count"] for t in body]
    assert counts == sorted(counts, reverse=True)


def test_topic_hub_returns_creators_and_publications():
    _auth()
    slug = client.get("/topics").json()[0]["slug"]  # a real, populated topic
    hub = client.get(f"/topics/{slug}").json()
    assert hub["slug"] == slug
    assert "creators" in hub and "publications" in hub
    assert len(hub["publications"]) > 0


def test_topic_hub_unknown_404():
    _auth()
    assert client.get("/topics/definitely-not-a-real-topic-xyz").status_code == 404
