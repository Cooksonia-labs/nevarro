"""`/health` must go red when the index is unusable.

Written from the symptom. `/health` returned a hardcoded ``"status": "ok"`` and
every number beside it — ``catalog_size``, ``lexicon_size``, ``search_backend`` —
describes the index without ever querying it. An index that returned nothing for
every query read exactly like a healthy one, and a liveness probe that cannot
fail is how a search fault survives a deploy.

These drive the probe from BOTH sides. Green against the real index is the
uninteresting half; the half that matters is that a broken index makes it red,
with a 503 so a platform healthcheck actually holds the deploy back rather than
a word in a body nothing reads.
"""

from unittest.mock import patch

from fastapi.testclient import TestClient

from app.catalog import Catalog
from app.main import app

client = TestClient(app)


def test_real_index_passes_the_self_check():
    res = client.get("/health")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ok"
    check = body["index_self_check"]
    assert check["ok"] is True
    # The query is named, so a reader can see WHICH document was proven rather
    # than trusting the word "ok".
    assert check["query"]
    assert check["rank"] >= 1


class _EmptyIndex:
    """An index that finds nothing — the fault the old probe could not see."""

    def search(self, query, limit=20, region=None):  # noqa: ARG002
        return []


def test_an_index_that_finds_nothing_makes_health_red():
    with patch("app.main._index", _EmptyIndex()):
        res = client.get("/health")
    assert res.status_code == 503, "a useless index must fail a platform healthcheck"
    body = res.json()
    assert body["status"] == "degraded"
    check = body["index_self_check"]
    assert check["ok"] is False
    assert "did not return its own document" in check["reason"]
    # Still reports the numbers, so the response says what was wrong rather than
    # just that something was.
    assert body["catalog_size"] >= 20


class _RaisingIndex:
    def search(self, query, limit=20, region=None):  # noqa: ARG002
        raise RuntimeError("index corrupt")


def test_an_index_that_raises_makes_health_red():
    with patch("app.main._index", _RaisingIndex()):
        res = client.get("/health")
    assert res.status_code == 503
    check = res.json()["index_self_check"]
    assert check["ok"] is False
    # Names the exception type: "search raised RuntimeError" is actionable,
    # a bare False is not.
    assert "RuntimeError" in check["reason"]


def test_an_empty_catalog_makes_health_red():
    """`catalog_size: 0` with `status: ok` was reachable before this."""
    with patch("app.main._catalog", Catalog(newsletters=[])):
        res = client.get("/health")
    assert res.status_code == 503
    body = res.json()
    assert body["catalog_size"] == 0
    assert body["index_self_check"] == {"ok": False, "reason": "catalog is empty"}


def test_the_probe_is_not_satisfied_by_returning_some_other_document():
    """Returning *a* result is not returning *the* result.

    A ranking regression that answers every query with the same popular title
    would keep `count` non-zero and look fine to any probe that only asserts
    "results came back".
    """

    class _WrongDocIndex:
        def __init__(self, hits):
            self._hits = hits

        def search(self, query, limit=20, region=None):  # noqa: ARG002
            return self._hits

    from app.main import _catalog

    # Three real hits, none of them the document being searched for.
    others = [n for n in _catalog.newsletters[1:4]]
    assert others, "fixture needs a catalog with several entries"

    class _Hit:
        def __init__(self, nl):
            self.newsletter = nl
            self.score = 1.0

    with patch("app.main._index", _WrongDocIndex([_Hit(n) for n in others])):
        res = client.get("/health")
    assert res.status_code == 503
    assert res.json()["index_self_check"]["returned"] == len(others)
