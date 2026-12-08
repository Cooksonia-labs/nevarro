"""`post_form` must identify Nevarro on every outbound signup POST.

This is the one request in the system that a publisher sees as a subscription
attempt. It shipped with no `User-Agent` at all, so it went out as
`Python-urllib/3.x` — dishonest by omission, and the agent string most likely to
be dropped by a WAF before a human ever sees it.
"""

from __future__ import annotations

import urllib.request


import pytest

from app import http_client


class _FakeResponse:
    """`post_form` uses `with urlopen(...)`, and `with` resolves `__enter__` on
    the *type*, not the instance — so this has to be a real class."""

    status = 200

    def __enter__(self) -> _FakeResponse:
        return self

    def __exit__(self, *exc: object) -> bool:
        return False


class _CapturedRequest:
    """Stands in for `urlopen`, recording the Request it was handed."""

    def __init__(self) -> None:
        self.req: urllib.request.Request | None = None

    def __call__(self, req, timeout=None):  # noqa: ANN001
        self.req = req
        return _FakeResponse()


@pytest.fixture
def captured(monkeypatch: pytest.MonkeyPatch) -> _CapturedRequest:
    cap = _CapturedRequest()
    monkeypatch.setattr(urllib.request, "urlopen", cap)
    return cap


def _header(req: urllib.request.Request, name: str) -> str | None:
    # urllib title-cases header keys internally; compare case-insensitively.
    for k, v in req.header_items():
        if k.lower() == name.lower():
            return v
    return None


def test_form_post_identifies_nevarro(captured: _CapturedRequest) -> None:
    http_client.post_form("https://example.com/s", {"email": "a@b.co"}, 5.0)
    assert captured.req is not None
    ua = _header(captured.req, "User-Agent")
    assert ua == http_client.USER_AGENT


def test_json_post_identifies_nevarro_too(captured: _CapturedRequest) -> None:
    """Ghost's magic-link endpoint takes the JSON branch — same rule applies."""
    http_client.post_form("https://example.com/s", {"email": "a@b.co"}, 5.0, as_json=True)
    ua = _header(captured.req, "User-Agent")
    assert ua == http_client.USER_AGENT


def test_the_agent_string_is_honest(captured: _CapturedRequest) -> None:
    """Names the product and carries a URL a publisher can look up.

    Pinned as a rule rather than a literal so the string can be revised, but not
    into a browser impersonation. A UA claiming Mozilla/Chrome/Safari would let
    us past exactly the checks that are the publisher saying no.
    """
    ua = http_client.USER_AGENT
    assert "Nevarro" in ua
    assert "+https://" in ua
    for spoof in ("Mozilla", "AppleWebKit", "Chrome", "Safari", "Gecko"):
        assert spoof not in ua, f"agent string impersonates a browser: {spoof}"


def test_python_urllib_default_is_overridden(captured: _CapturedRequest) -> None:
    """The actual regression: urllib's default must not survive."""
    http_client.post_form("https://example.com/s", {"email": "a@b.co"}, 5.0)
    ua = _header(captured.req, "User-Agent")
    assert ua is not None
    assert "Python-urllib" not in ua


def test_caller_supplied_headers_merge_without_dropping_the_agent(
    captured: _CapturedRequest,
) -> None:
    """A form POST needs a Referer and cookies; adding them must not strip the UA."""
    http_client.post_form(
        "https://example.com/s",
        {"email": "a@b.co"},
        5.0,
        headers={"Referer": "https://example.com/signup"},
    )
    assert _header(captured.req, "User-Agent") == http_client.USER_AGENT
    assert _header(captured.req, "Referer") == "https://example.com/signup"


def test_content_type_still_distinguishes_form_from_json(captured: _CapturedRequest) -> None:
    http_client.post_form("https://example.com/s", {"e": "1"}, 5.0)
    assert _header(captured.req, "Content-Type") == "application/x-www-form-urlencoded"
    http_client.post_form("https://example.com/s", {"e": "1"}, 5.0, as_json=True)
    assert _header(captured.req, "Content-Type") == "application/json"
