"""Bounded in-memory containers.

The search service is a single long-lived uvicorn process, so any module-level
dict or set that only ever grows is a leak measured in process uptime rather
than in requests. Three of them existed, each keyed on something a caller
chooses — a query string, a publisher domain — which is to say each was
unbounded by construction rather than by accident.

Everything here evicts by **insertion order**, which `dict` has guaranteed since
3.7; `move_to_end` on touch turns that into LRU. Nothing here is thread-safe
because nothing here needs to be: uvicorn runs one process with one event loop,
and every call site is synchronous.
"""

from __future__ import annotations

from collections import OrderedDict
from typing import Generic, Iterable, TypeVar

V = TypeVar("V")


class BoundedSet:
    """A set with a hard cap. Adding past it drops the least-recently-added member.

    Membership is a hint, not a guarantee: an entry evicted under pressure
    reports absent. Every caller must therefore treat a miss as "unknown", not
    as "definitely not seen" — which is exactly the shape of the de-duplication
    this replaces, where a miss costs one redundant write.
    """

    def __init__(self, max_entries: int) -> None:
        if max_entries <= 0:
            raise ValueError("max_entries must be positive")
        self._max = max_entries
        self._items: OrderedDict[str, None] = OrderedDict()

    def __contains__(self, item: object) -> bool:
        return item in self._items

    def __len__(self) -> int:
        return len(self._items)

    def add(self, item: str) -> None:
        if item in self._items:
            self._items.move_to_end(item)
        else:
            self._items[item] = None
            while len(self._items) > self._max:
                self._items.popitem(last=False)

    def update(self, items: Iterable[str]) -> None:
        for item in items:
            self.add(item)

    def clear(self) -> None:
        self._items.clear()


class BoundedDict(Generic[V]):
    """A dict with a hard cap, evicting the least-recently-written entry.

    LRU on *write* rather than on read, because the one caller that matters
    (search analytics) writes on every hit — so a query that keeps being
    searched keeps its place, and the entries that fall off the end are the ones
    nobody has asked for in a long time. That is the right thing to lose.
    """

    def __init__(self, max_entries: int) -> None:
        if max_entries <= 0:
            raise ValueError("max_entries must be positive")
        self._max = max_entries
        self._items: OrderedDict[str, V] = OrderedDict()

    def __contains__(self, key: object) -> bool:
        return key in self._items

    def __len__(self) -> int:
        return len(self._items)

    def get(self, key: str, default: V | None = None) -> V | None:
        return self._items.get(key, default)

    def __getitem__(self, key: str) -> V:
        return self._items[key]

    def __setitem__(self, key: str, value: V) -> None:
        self._items[key] = value
        self._items.move_to_end(key)
        while len(self._items) > self._max:
            self._items.popitem(last=False)

    def values(self) -> Iterable[V]:
        return self._items.values()

    def clear(self) -> None:
        self._items.clear()


def evict_to_cap(mapping: dict, max_entries: int) -> int:
    """Drop oldest entries until `mapping` holds at most `max_entries`.

    For the two TTL caches, which own their own expiry inside the stored tuple
    and so cannot simply become a `BoundedDict`. They previously called
    `.clear()` on reaching the cap — correct for memory, but it throws away 511
    warm entries to make room for one, so every fill cycle ends in a latency
    cliff where a burst of queries all miss at once. Evicting one at a time
    bounds memory identically without the cliff.

    Returns how many were dropped.
    """
    dropped = 0
    while len(mapping) >= max_entries:
        mapping.pop(next(iter(mapping)))
        dropped += 1
    return dropped
