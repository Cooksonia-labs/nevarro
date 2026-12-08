import time

import jwt
import pytest
from fastapi.testclient import TestClient

from app.config import get_settings
from app.db import get_web_search_provider
from app.main import app
from app.web_search import (
    NullWebSearchProvider,
    TypesenseWebSearchProvider,
    WebNewsletter,
    WebSearchError,
    clean_name,
)

settings = get_settings()


def _client(provider):
    app.dependency_overrides[get_web_search_provider] = lambda: provider
    client = TestClient(app)
    token = jwt.encode(
        {"userId": "user-1", "iat": int(time.time())}, settings.jwt_secret, algorithm="HS256"
    )
    client.cookies.set(settings.session_cookie_name, token)
    return client


def teardown_function() -> None:
    app.dependency_overrides.clear()


# --- clean_name (unchanged, still shared with /subscribe) -------------------


def test_clean_name_prefers_the_specific_segment_of_a_split_title():
    assert clean_name("Money Stuff | Bloomberg", "bloomberg.com") == "Money Stuff"
    assert clean_name("Money Stuff — Bloomberg", "bloomberg.com") == "Money Stuff"
    assert clean_name("Money Stuff - Bloomberg", "bloomberg.com") == "Money Stuff"


def test_clean_name_strips_edge_separators_left_by_empty_title_segments():
    assert (
        clean_name("| Waterloo Data and Artificial Intelligence Institute", "uwaterloo.ca")
        == "Waterloo Data and Artificial Intelligence Institute"
    )
    assert clean_name("· The Browser", "thebrowser.com") == "The Browser"
    assert clean_name("Waterloo AI Weekly |", "uwaterloo.ca") == "Waterloo AI Weekly"
    assert clean_name(": Dense Discovery", "densediscovery.com") == "Dense Discovery"


def test_clean_name_collapses_whitespace_and_passes_clean_titles_through():
    assert clean_name("  The   Diff  ", "thediff.co") == "The Diff"
    assert clean_name("Not Boring by Packy McCormick", "notboring.co") == (
        "Not Boring by Packy McCormick"
    )


def test_clean_name_falls_back_to_the_host_for_all_chrome_titles():
    assert clean_name("Subscribe", "howtorich.beehiiv.com") == "howtorich"
    assert clean_name("| |", "howtorich.beehiiv.com") == "howtorich"
    # kit.com profile pages title themselves "Posts" — chrome, not a name.
    assert clean_name("Posts", "heidirunsabroad.kit.com") == "heidirunsabroad"
    assert clean_name("Archive", "jane.buttondown.email") == "jane"


# --- TypesenseWebSearchProvider (unit, fake client) ------------------------


class _FakeDocuments:
    def __init__(self, store):
        self._store = store

    def search(self, params):
        self._store["last"] = params
        if self._store.get("raise"):
            raise RuntimeError("typesense down")
        return self._store.get("response", {"grouped_hits": []})


class _FakeCollections:
    def __init__(self, store):
        self._store = store

    def __getitem__(self, name):
        self._store["collection"] = name
        return type("C", (), {"documents": _FakeDocuments(self._store)})()


class _FakeClient:
    def __init__(self):
        self.store = {}
        self.collections = _FakeCollections(self.store)


def _grouped(*docs):
    return {
        "grouped_hits": [
            {"group_key": [d["sender_id"]], "hits": [{"document": d}]} for d in docs
        ]
    }


def _doc(sender_id, sender_name, sender_domain, subject="Edition", snippet="s"):
    return {
        "sender_id": sender_id,
        "sender_name": sender_name,
        "sender_domain": sender_domain,
        "subject": subject,
        "snippet": snippet,
    }


def test_provider_maps_grouped_hits_to_newsletters():
    client = _FakeClient()
    client.store["response"] = _grouped(
        _doc("s1", "Import AI", "importai.net", snippet="weekly AI"),
        _doc("s2", "Money Stuff", "money.substack.com"),
    )
    provider = TypesenseWebSearchProvider(client, "newsletter_issues")
    results = provider.search("ai")
    assert [(n.name, n.domain, n.url) for n in results] == [
        ("Import AI", "importai.net", "https://importai.net/"),
        ("Money Stuff", "money.substack.com", "https://money.substack.com/"),
    ]
    assert results[0].description == "weekly AI"


def test_provider_query_is_typo_tolerant_and_grouped_by_sender():
    client = _FakeClient()
    TypesenseWebSearchProvider(client, "newsletter_issues").search("ai")
    params = client.store["last"]
    assert params["num_typos"] == 2
    assert params["group_by"] == "sender_id"
    assert params["query_by"].startswith("subject")
    assert "_text_match:desc" in params["sort_by"]
    assert params["filter_by"] == "discoverable:=true"


def test_provider_user_scope_filters_by_sender_ids():
    client = _FakeClient()
    TypesenseWebSearchProvider(client, "newsletter_issues").search("ai", sender_ids=["a", "b"])
    assert client.store["last"]["filter_by"] == "sender_id:[`a`,`b`]"


def test_provider_user_scope_with_no_subscriptions_matches_nothing():
    client = _FakeClient()
    TypesenseWebSearchProvider(client, "newsletter_issues").search("ai", sender_ids=[])
    assert client.store["last"]["filter_by"] == "sender_id:=__none__"


def test_provider_dedupes_by_domain():
    client = _FakeClient()
    client.store["response"] = _grouped(
        _doc("s1", "Import AI", "importai.net"),
        _doc("s2", "Import AI (alt)", "importai.net"),
    )
    results = TypesenseWebSearchProvider(client, "newsletter_issues").search("ai")
    assert [n.domain for n in results] == ["importai.net"]


def test_provider_suggest_returns_distinct_names_with_prefix():
    client = _FakeClient()
    client.store["response"] = _grouped(
        _doc("s1", "Import AI", "importai.net"),
        _doc("s2", "Import AI", "importai.net"),
        _doc("s3", "Money Stuff", "money.substack.com"),
    )
    provider = TypesenseWebSearchProvider(client, "newsletter_issues")
    assert provider.suggest("imp") == ["Import AI", "Money Stuff"]
    assert client.store["last"]["prefix"] is True


def test_provider_raises_web_search_error_when_typesense_fails():
    client = _FakeClient()
    client.store["raise"] = True
    with pytest.raises(WebSearchError):
        TypesenseWebSearchProvider(client, "newsletter_issues").search("ai")


# --- endpoint stubs --------------------------------------------------------


class _StubProvider:
    def __init__(self, items, suggestions=None):
        self._items = items
        self._suggestions = suggestions or []
        self.last_sender_ids = "unset"

    def search(self, query, limit=50, *, sender_ids=None, discoverable_only=True):
        self.last_sender_ids = sender_ids
        return self._items

    def suggest(self, query, limit=6):
        return self._suggestions


class _RaisingProvider:
    def search(self, query, limit=50, *, sender_ids=None, discoverable_only=True):
        raise WebSearchError("typesense unreachable")

    def suggest(self, query, limit=6):
        raise WebSearchError("typesense unreachable")


def _nl(domain, name="A Newsletter"):
    return WebNewsletter(id=domain, name=name, domain=domain, description="d", url=f"https://{domain}")


# --- /search/web endpoint --------------------------------------------------


def test_web_search_status_ok_on_success():
    client = _client(_StubProvider([_nl("newthing.substack.com", "New Thing")]))
    body = client.get("/search/web", params={"q": "tech"}).json()
    assert body["status"] == "ok"
    assert body["configured"] is True
    assert [r["domain"] for r in body["results"]] == ["newthing.substack.com"]


def test_web_search_reports_unavailable_on_provider_failure():
    # A real outage must be distinguishable from "no matches".
    body = _client(_RaisingProvider()).get("/search/web", params={"q": "tech"}).json()
    assert body["configured"] is True
    assert body["status"] == "unavailable"
    assert body["results"] == []


def test_web_search_dedupes_against_catalog():
    # stratechery.com is in the seed catalog → dropped; the fresh one stays.
    items = [_nl("stratechery.com"), _nl("newthing.substack.com")]
    body = _client(_StubProvider(items)).get("/search/web", params={"q": "tech"}).json()
    domains = [r["domain"] for r in body["results"]]
    assert "stratechery.com" not in domains
    assert "newthing.substack.com" in domains


def test_web_search_not_configured_without_typesense():
    body = _client(NullWebSearchProvider()).get("/search/web", params={"q": "tech"}).json()
    assert body["configured"] is False
    assert body["results"] == []


def test_web_search_scope_mine_passes_subscribed_sender_ids(monkeypatch):
    import app.main as main

    monkeypatch.setattr(main, "get_user_subscribed_sender_ids", lambda uid: ["snd_x", "snd_y"])
    stub = _StubProvider([_nl("newthing.substack.com")])
    res = _client(stub).get("/search/web", params={"q": "tech", "scope": "mine"})
    assert res.status_code == 200
    assert stub.last_sender_ids == ["snd_x", "snd_y"]


def test_web_search_scope_all_does_not_scope_by_user():
    stub = _StubProvider([_nl("newthing.substack.com")])
    _client(stub).get("/search/web", params={"q": "tech"})
    assert stub.last_sender_ids is None  # open discovery


def test_web_search_rejects_bad_scope():
    res = _client(_StubProvider([])).get("/search/web", params={"q": "t", "scope": "bogus"})
    assert res.status_code == 422


def test_web_search_requires_session():
    app.dependency_overrides[get_web_search_provider] = lambda: NullWebSearchProvider()
    assert TestClient(app).get("/search/web", params={"q": "tech"}).status_code == 401


# --- /search/autocomplete endpoint -----------------------------------------


def test_autocomplete_returns_suggestions():
    stub = _StubProvider([], suggestions=["Import AI", "Money Stuff"])
    body = _client(stub).get("/search/autocomplete", params={"q": "im"}).json()
    assert body == {"query": "im", "suggestions": ["Import AI", "Money Stuff"]}


def test_autocomplete_empty_when_provider_unconfigured():
    body = _client(NullWebSearchProvider()).get("/search/autocomplete", params={"q": "im"}).json()
    assert body["suggestions"] == []


def test_autocomplete_swallows_provider_errors():
    body = _client(_RaisingProvider()).get("/search/autocomplete", params={"q": "im"}).json()
    assert body["suggestions"] == []


def test_autocomplete_requires_session():
    app.dependency_overrides[get_web_search_provider] = lambda: NullWebSearchProvider()
    assert TestClient(app).get("/search/autocomplete", params={"q": "im"}).status_code == 401


# --- provider selection ----------------------------------------------------


def _factory_settings(monkeypatch, **kwargs):
    import app.db as db
    from app.config import Settings

    monkeypatch.setattr(db, "get_settings", lambda: Settings(_env_file=None, **kwargs))
    return db


def test_web_provider_is_null_without_typesense(monkeypatch):
    # No Typesense → no web-search provider. Open discovery is served by the
    # crawler-grown catalog (/discover); /search/web reports configured=false.
    db = _factory_settings(monkeypatch)
    db._web_provider = None
    try:
        assert isinstance(db.get_web_search_provider(), NullWebSearchProvider)
    finally:
        db._web_provider = None


def test_web_provider_is_typesense_when_configured(monkeypatch):
    db = _factory_settings(monkeypatch, typesense_host="localhost", typesense_api_key="k")
    db._web_provider = None
    try:
        provider = db.get_web_search_provider()
        assert isinstance(provider, TypesenseWebSearchProvider)
    finally:
        db._web_provider = None
