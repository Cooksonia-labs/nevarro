"""Per-key fixed-window rate limiting for the anonymous demo endpoint.

In-memory on purpose: the service runs as a single uvicorn process, and the
landing-page demo only needs "stop a scraper", not distributed quotas.
"""

from __future__ import annotations

import time

# Keep the bookkeeping dict from growing without bound under a spray of
# distinct client IPs; expired windows are swept once past this size.
_SWEEP_THRESHOLD = 10_000


class FixedWindowLimiter:
    """Allow at most `limit` calls per `window_seconds` for each key."""

    def __init__(self, limit: int, window_seconds: float) -> None:
        self.limit = limit
        self.window = window_seconds
        self._windows: dict[str, tuple[float, int]] = {}

    def allow(self, key: str, now: float | None = None) -> bool:
        t = time.monotonic() if now is None else now
        start, count = self._windows.get(key, (t, 0))
        if t - start >= self.window:
            start, count = t, 0
        if count >= self.limit:
            self._windows[key] = (start, count)
            return False
        self._windows[key] = (start, count + 1)
        if len(self._windows) > _SWEEP_THRESHOLD:
            self._windows = {k: v for k, v in self._windows.items() if t - v[0] < self.window}
        return True

    def reset(self) -> None:
        """Forget all windows (tests)."""
        self._windows.clear()
