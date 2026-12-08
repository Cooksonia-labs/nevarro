"""Where a search request actually spends its time.

This service had no latency instrumentation at all. `time.monotonic` appeared
only as a cache clock and a rate-limit pacer, and uvicorn's access log carries no
durations — so "discovery feels slow" could not be answered from the running
process. Every diagnosis had to be reconstructed by reading code and timing the
endpoint from outside, which cannot see *which stage* the time went to.

That matters here more than it usually would, because the stages have wildly
different costs and completely different fixes: an upstream web walk (seconds,
fixed by caching), a pure-Python scoring pass (CPU, fixed by vectorising), and a
Postgres round trip (fixed by not doing it on the read path). A single total
tells you something is slow and nothing about which.

Deliberately mirrors `InterpretCounters` in `interpret.py`:

* **Process-local, reset by every restart.** These diagnose the running process.
  Durability would mean a metrics backend, which is a different decision.
* **Locked**, because endpoints are sync `def` and FastAPI runs them on the anyio
  threadpool — list append plus trim is a read-modify-write across threads.
* **Bounded**, so a long-lived process cannot grow this without limit. It is a
  rolling window of recent requests, not a history.
"""

from __future__ import annotations

import threading
import time
from types import TracebackType

# Samples kept per stage. A rolling window: enough that a p95 means something,
# small enough that the whole structure stays trivial next to the catalog.
WINDOW = 256


def _percentile(ordered: list[float], pct: float) -> float:
    """Nearest-rank percentile over an already-sorted list.

    Nearest-rank rather than interpolating: these are millisecond timings read by
    a human off `/health`, and an interpolated value is a number no request ever
    actually took.
    """
    if not ordered:
        return 0.0
    rank = max(1, min(len(ordered), int(round(pct / 100.0 * len(ordered)))))
    return ordered[rank - 1]


class StageLatencies:
    """Rolling per-stage timings, in milliseconds."""

    def __init__(self, window: int = WINDOW) -> None:
        self._lock = threading.Lock()
        self._samples: dict[str, list[float]] = {}
        self._window = window

    def record(self, stage: str, ms: float) -> None:
        with self._lock:
            series = self._samples.setdefault(stage, [])
            series.append(ms)
            if len(series) > self._window:
                del series[: len(series) - self._window]

    def snapshot(self) -> dict[str, dict[str, float]]:
        """`{stage: {n, p50, p95}}`, rounded — a readable `curl` of /health.

        Stages with no samples are absent rather than zero: "nothing has called
        this" and "this is instant" want different responses, and a zero row
        reads as the second.
        """
        with self._lock:
            series = {stage: sorted(vals) for stage, vals in self._samples.items() if vals}
        return {
            stage: {
                "n": len(vals),
                "p50": round(_percentile(vals, 50), 1),
                "p95": round(_percentile(vals, 95), 1),
            }
            for stage, vals in series.items()
        }

    def reset(self) -> None:
        """Tests only — the running service never resets mid-life."""
        with self._lock:
            self._samples = {}


LATENCY = StageLatencies()


class measure:
    """Time a block and record it under `stage`. Also usable as a plain timer.

    Records even when the block raises: a stage that blew up still consumed the
    wall clock the caller waited through, and dropping those samples would make a
    failing dependency look like a fast one.
    """

    __slots__ = ("_stage", "_stats", "_start", "ms")

    def __init__(self, stage: str, stats: StageLatencies | None = None) -> None:
        self._stage = stage
        self._stats = stats if stats is not None else LATENCY
        self._start = 0.0
        self.ms = 0.0

    def __enter__(self) -> "measure":
        self._start = time.monotonic()
        return self

    def __exit__(
        self,
        exc_type: type[BaseException] | None,
        exc: BaseException | None,
        tb: TracebackType | None,
    ) -> None:
        self.ms = (time.monotonic() - self._start) * 1000.0
        self._stats.record(self._stage, self.ms)
