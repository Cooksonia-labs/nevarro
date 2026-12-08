"""Headless-rendered fetching for JS-heavy discovery pages.

Substack and beehiiv discovery pages are fully client-rendered — their newsletter
links load via XHR after the page's JavaScript runs, so a plain HTTP fetch returns
none of them. This renders a listing page in a headless browser (Playwright) and
hands back the final DOM, which `extract_newsletter_domains` then reads.

Deliberately optional and self-gating: `build_render_fetcher()` returns `None` when
Playwright or its browser isn't installed, so the crawler falls back to plain HTTP
(Ghost + any server-rendered/embedded source still works). Only the crawl job needs
the browser; the API service never imports this.
"""

from __future__ import annotations

import logging
from types import TracebackType

logger = logging.getLogger("nevarro.search.crawl.render")

USER_AGENT = "NevarroNewsletterCrawler/1.0 (+https://nevarroapp.com)"


class RenderFetcher:
    """A `fetch(url) -> html` that renders each page in a shared headless browser.

    Holds one browser open across calls (cheap per-page), so create it once per
    crawl run and `close()` it after — or use it as a context manager."""

    def __init__(
        self,
        playwright,
        browser,
        *,
        timeout_ms: int = 20_000,
        settle_ms: int = 2500,
        scroll_passes: int = 8,
        scroll_wait_ms: int = 1000,
    ) -> None:
        self._pw = playwright
        self._browser = browser
        self._timeout_ms = timeout_ms
        self._settle_ms = settle_ms
        self._scroll_passes = scroll_passes
        self._scroll_wait_ms = scroll_wait_ms

    def __call__(self, url: str) -> str:
        page = self._browser.new_page(user_agent=USER_AGENT)
        try:
            # `domcontentloaded` (not `networkidle`): SPAs like Substack keep the
            # network busy with analytics/polling forever, so networkidle hangs.
            # A short settle wait lets the client render its first page of results.
            page.goto(url, wait_until="domcontentloaded", timeout=self._timeout_ms)
            page.wait_for_timeout(self._settle_ms)
            # Discovery lists are infinite-scroll — keep scrolling to pull in more
            # publications than the initial viewport (a "wine" search yields 32
            # domains at 4 passes, 46 at 10). Stop as soon as a scroll adds no new
            # content: small niches exhaust after a pass or two, which both avoids
            # wasted passes AND spares the platform's shared rate-limit budget for
            # the *next* topic in the crawl. The cap is kept moderate (not 20+)
            # for the same reason: deep per-page scrolling starves later topics
            # and, past ~20 rapid passes, the platform just serves empty pages.
            last_height = -1.0
            for _ in range(self._scroll_passes):
                page.mouse.wheel(0, 24_000)
                page.wait_for_timeout(self._scroll_wait_ms)
                try:
                    height = page.evaluate("document.body.scrollHeight")
                except Exception:
                    height = None
                if isinstance(height, (int, float)):
                    if height <= last_height:
                        break  # list exhausted — no new content loaded
                    last_height = float(height)
            return page.content()
        except Exception as exc:  # a slow/blocked page just yields nothing
            logger.warning("render failed for %s: %s", url, exc)
            return ""
        finally:
            page.close()

    def close(self) -> None:
        try:
            self._browser.close()
        finally:
            self._pw.stop()

    def __enter__(self) -> RenderFetcher:
        return self

    def __exit__(
        self,
        exc_type: type[BaseException] | None,
        exc: BaseException | None,
        tb: TracebackType | None,
    ) -> None:
        self.close()


def build_render_fetcher(*, timeout_ms: int = 20_000) -> RenderFetcher | None:
    """A headless-browser fetcher, or `None` when Playwright/Chromium isn't
    available (caller falls back to plain HTTP).

    Prefers Playwright's bundled Chromium (what prod installs via
    `playwright install chromium`); falls back to a system-installed Chrome
    (`channel="chrome"`) so the crawler still renders wherever a browser exists."""
    try:
        from playwright.sync_api import sync_playwright
    except Exception:
        logger.info("playwright not installed; harvest uses plain HTTP")
        return None
    try:
        pw = sync_playwright().start()
    except Exception as exc:
        logger.warning("playwright unavailable (%s); harvest uses plain HTTP", exc)
        return None
    for launch in (lambda: pw.chromium.launch(headless=True),
                   lambda: pw.chromium.launch(headless=True, channel="chrome")):
        try:
            return RenderFetcher(pw, launch(), timeout_ms=timeout_ms)
        except Exception:
            continue
    logger.warning("no headless browser available; harvest uses plain HTTP")
    pw.stop()
    return None
