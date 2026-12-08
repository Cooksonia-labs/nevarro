"""Polite HTML fetching for harvest sources.

Wraps a raw HTTP getter with the manners a crawler owes a host: obey
`robots.txt`, rate-limit per host, send an identifying User-Agent. The raw
getter, clock, and sleep are injected so the whole policy is unit-tested without
network or real time; `build_polite_fetcher()` wires the httpx-backed getter for
production.

A fetcher is a plain `Callable[[str], str]` returning page HTML or `""` (robots
disallow, non-2xx, non-HTML, or error) — callers treat an empty string as
"nothing here", never an exception.
"""

from __future__ import annotations

import time
from collections.abc import Callable
from urllib.parse import urlparse, urlunparse
from urllib.robotparser import RobotFileParser

USER_AGENT = "NevarroNewsletterCrawler/1.0 (+https://nevarroapp.com)"

# (status_code, content_type, body) for a URL. Injected so tests drive it.
HttpGet = Callable[[str], tuple[int, str, str]]


class PoliteFetcher:
    def __init__(
        self,
        http_get: HttpGet,
        *,
        min_interval: float = 1.0,
        respect_robots: bool = True,
        user_agent: str = USER_AGENT,
        now: Callable[[], float] = time.monotonic,
        sleep: Callable[[float], None] = time.sleep,
    ) -> None:
        self._http_get = http_get
        self._min_interval = min_interval
        self._respect_robots = respect_robots
        self._ua = user_agent
        self._now = now
        self._sleep = sleep
        self._last: dict[str, float] = {}
        self._robots: dict[str, RobotFileParser | None] = {}

    def __call__(self, url: str) -> str:
        host = urlparse(url).netloc.lower()
        if not host:
            return ""
        if self._respect_robots and not self._allowed(host, url):
            return ""
        self._throttle(host)
        try:
            status, content_type, body = self._http_get(url)
        except Exception:
            return ""
        if status != 200 or "html" not in content_type.lower():
            return ""
        return body

    def _throttle(self, host: str) -> None:
        last = self._last.get(host)
        now = self._now()
        if last is not None:
            wait = self._min_interval - (now - last)
            if wait > 0:
                self._sleep(wait)
                now = self._now()
        self._last[host] = now

    def _allowed(self, host: str, url: str) -> bool:
        if host not in self._robots:
            self._robots[host] = self._load_robots(host, url)
        parser = self._robots[host]
        # No robots (missing / unfetchable) → default allow.
        return parser is None or parser.can_fetch(self._ua, url)

    def _load_robots(self, host: str, url: str) -> RobotFileParser | None:
        parts = urlparse(url)
        robots_url = urlunparse((parts.scheme, parts.netloc, "/robots.txt", "", "", ""))
        try:
            status, _content_type, body = self._http_get(robots_url)
        except Exception:
            return None
        if status != 200 or not body:
            return None
        parser = RobotFileParser()
        parser.parse(body.splitlines())
        return parser


def build_polite_fetcher(*, timeout: float = 8.0, min_interval: float = 1.0) -> PoliteFetcher:
    """Production fetcher: httpx-backed getter behind the politeness policy."""
    import httpx

    client = httpx.Client(
        timeout=timeout,
        follow_redirects=True,
        headers={"User-Agent": USER_AGENT, "Accept": "text/html"},
    )

    def http_get(url: str) -> tuple[int, str, str]:
        res = client.get(url)
        return res.status_code, res.headers.get("content-type", ""), res.text

    return PoliteFetcher(http_get, min_interval=min_interval)
