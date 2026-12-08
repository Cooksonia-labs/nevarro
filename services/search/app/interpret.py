"""Learning what a query means when the lexicon doesn't already know.

`data/query_lexicon.json` ships 24 hand-written entries. That fixes 24 queries.
The tail — "birkenstocks", "gaza", "bitcoin halving", every brand and event nobody
has typed into a JSON file yet — still lands on a corpus that has no words for it.
This module closes that: on a query the lexicon doesn't resolve *and* that returned
weak results, it asks a model what the query means and writes the answer back into
the lexicon, so the next person to search it gets the fixed behaviour.

Three properties make that affordable:

* **It never runs on the request path.** The call is scheduled in a FastAPI
  `BackgroundTasks` callback, after the response has been serialized and sent. The
  searcher's latency is unchanged whether this is on, off, slow, or broken.
* **The call rate decays toward zero.** A query is only interpreted when
  `rewrite_query(q).matched_keys` is empty, and *both* outcomes — a real answer or a
  `negative_entry` — fill that in permanently. Every query is asked about at most
  once, ever.
* **Failure is inert.** Every path returns `None` rather than raising. The
  deterministic ranker is what serves the response; this only ever adds vocabulary.

The seam is the one already used for embeddings (`embeddings.Embedder`): a Protocol,
a fake, and a real implementation chosen by config — so CI never needs a key and
never makes a network call.
"""

from __future__ import annotations

import logging
import threading
import time
from dataclasses import dataclass
from typing import Protocol, Sequence

from .bounded import evict_to_cap
from .lexicon import LexiconEntry, normalize_key
from .ratelimit import FixedWindowLimiter
from .rewrite import tokenize

logger = logging.getLogger("nevarro.search.interpret")

# A model answer below this confidence is treated as "didn't really know" and
# recorded as a negative entry rather than shipped into the ranker.
MIN_CONFIDENCE = 0.5
# Expansion terms per entry. Matches the shape of the hand-written seed entries;
# more than this dilutes the expansion leg rather than sharpening it.
MAX_TERMS = 8
MAX_CATEGORIES = 2

# In-process answer cache. Covers the window between scheduling a call and the
# write-back landing, so a burst of debounced keystrokes on one settled query
# makes a single call. TTL is long because the answer is a fact about the world.
_CACHE_TTL_S = 24 * 60 * 60
_CACHE_MAX = 2048

# A global ceiling, keyed on a constant rather than per-user: this is a spend
# limit on the whole service, not fairness between callers.
_GLOBAL_LIMIT_PER_MINUTE = 60


class InterpretCounters:
    """Five numbers that separate a working learner from a broken one.

    This feature has been armed three times and silently learned nothing — a
    prompt missing two fields, a confidence gate rejecting every answer, and a
    trigger reading the post-blend hit list. From outside, all three looked
    identical: `lexicon_size` flat at 24. One number, four possible meanings
    (working-but-idle, never triggering, calling-and-discarding, or writing and
    losing).

    Read as a funnel, each stage narrowing the one above, the failure is obvious
    without a live investigation:

        evaluated high, judged_weak 0      -> the trigger never fires
        judged_weak high, called 0         -> gated by cache or rate limit
        called high, accepted 0            -> calling the model, discarding answers
        accepted high, written 0           -> learning, then losing the write

    Process-local and reset by every restart, deliberately: these diagnose the
    running process, and Railway rebuilds this service on most commits. Durability
    belongs to the lexicon itself, not to its telemetry.

    Locked because the writes happen on a threadpool — `_interpret_and_learn` runs
    as a sync background task — and `d[k] += 1` is a read-modify-write that can
    drop increments under concurrency.
    """

    FIELDS = (
        "queries_evaluated",
        "judged_weak",
        "interpreter_called",
        "answers_accepted",
        "entries_written",
    )

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._counts = dict.fromkeys(self.FIELDS, 0)

    def bump(self, field: str) -> None:
        if field not in self._counts:  # a typo must not create a phantom counter
            raise KeyError(field)
        with self._lock:
            self._counts[field] += 1

    def snapshot(self) -> dict[str, int]:
        with self._lock:
            return dict(self._counts)

    def reset(self) -> None:
        """Tests only — the running service never resets mid-life."""
        with self._lock:
            self._counts = dict.fromkeys(self.FIELDS, 0)


COUNTERS = InterpretCounters()


@dataclass(frozen=True)
class Interpretation:
    """What a model says a query means."""

    understood: bool
    meaning: str = ""
    terms: tuple[str, ...] = ()
    categories: tuple[str, ...] = ()
    confidence: float = 0.0


class QueryInterpreter(Protocol):
    def interpret(self, query: str) -> Interpretation | None:
        """World knowledge for `query`, or None on ANY failure.

        Implementations must never raise: the caller is a background task whose
        only job is to add vocabulary, and a search service must not degrade
        because a model was slow.
        """
        ...


class NullInterpreter:
    """The default. Does nothing, costs nothing, needs no credential."""

    def interpret(self, query: str) -> Interpretation | None:
        return None


class FakeInterpreter:
    """Canned answers for tests — the `FakeEmbedder` of this module.

    Records what it was asked so a test can assert the *call rate*, which is the
    property that actually matters here.
    """

    def __init__(self, answers: dict[str, Interpretation] | None = None) -> None:
        self.answers = answers or {}
        self.calls: list[str] = []

    def interpret(self, query: str) -> Interpretation | None:
        self.calls.append(query)
        return self.answers.get(normalize_key(query))


def sanitize(
    raw: Interpretation, query: str, allowed_categories: Sequence[str]
) -> Interpretation | None:
    """Post-validate a model answer in our own code.

    The schema constrains the *shape*; this constrains the *content*. A category
    the catalog doesn't have can never boost anything, and a term echoing the
    query adds no information while doubling that word's weight on the expansion
    leg. Returns None when nothing usable survives — the caller records that as a
    negative entry, so we never pay to ask the same question twice.
    """
    if not raw.understood or raw.confidence < MIN_CONFIDENCE:
        return None

    allowed = set(allowed_categories)
    query_tokens = set(tokenize(query))

    terms: list[str] = []
    for term in raw.terms:
        for token in tokenize(term):
            if token not in query_tokens and token not in terms:
                terms.append(token)
    categories = [c for c in dict.fromkeys(raw.categories) if c in allowed]

    if not terms and not categories:
        return None
    return Interpretation(
        understood=True,
        meaning=raw.meaning,
        terms=tuple(terms[:MAX_TERMS]),
        categories=tuple(categories[:MAX_CATEGORIES]),
        confidence=raw.confidence,
    )


def to_entry(query: str, interpretation: Interpretation) -> LexiconEntry:
    """A learned lexicon entry. `source="ai"` so a human can audit, promote, or
    delete what the model taught the ranker."""
    return LexiconEntry(
        key=normalize_key(query),
        meaning=interpretation.meaning,
        terms=interpretation.terms,
        categories=interpretation.categories,
        source="ai",
        confidence=interpretation.confidence,
    )


class CachingInterpreter:
    """TTL + negative cache + a global rate ceiling around another interpreter.

    The negative half is the important one: a query the model declined is exactly
    the query a retry loop would ask about forever.
    """

    def __init__(
        self,
        inner: QueryInterpreter,
        *,
        ttl_s: float = _CACHE_TTL_S,
        max_entries: int = _CACHE_MAX,
        limiter: FixedWindowLimiter | None = None,
    ) -> None:
        self._inner = inner
        self._ttl = ttl_s
        self._max = max_entries
        self._limiter = limiter or FixedWindowLimiter(_GLOBAL_LIMIT_PER_MINUTE, 60.0)
        self._cache: dict[str, tuple[float, Interpretation | None]] = {}

    def interpret(self, query: str) -> Interpretation | None:
        key = normalize_key(query)
        now = time.monotonic()
        hit = self._cache.get(key)
        if hit is not None and now - hit[0] < self._ttl:
            return hit[1]
        if not self._limiter.allow("global"):
            logger.warning("query interpretation rate-limited; skipping %r", key)
            return None
        COUNTERS.bump("interpreter_called")
        answer = self._inner.interpret(query)
        self._cache[key] = (now, answer)
        evict_to_cap(self._cache, self._max)
        return answer


# The vendors this service actually implements. `apps/api`'s `AI_PROVIDER` also
# accepts `fake`, and may grow more; anything not in here is not something this
# module can call.
IMPLEMENTED_PROVIDERS = ("gemini", "anthropic")
DEFAULT_PROVIDER = "gemini"


def resolve_provider(settings) -> str | None:
    """Which vendor answers, or None if the configured value names none we have.

    One concept should have one setting name, so this reads the platform-wide
    `AI_PROVIDER` that `apps/api` and the worker already use, with
    `QUERY_AI_PROVIDER` kept as a narrower override for when search alone must
    differ. Specific wins, then shared, then the default.

    **An unrecognised value returns None rather than falling through to Gemini**,
    which is what the previous `if anthropic: ... else: gemini` did. `fake` is a
    real, meaningful value of `AI_PROVIDER` in `apps/api` — it means "never call
    out" — and a shared project-level variable set to it would have made this
    service start billable Gemini calls under a setting chosen to prevent
    exactly that. The same reasoning covers a typo: a name we do not implement
    must not route money at a vendor nobody named.
    """
    chosen = (settings.query_ai_provider or settings.ai_provider or DEFAULT_PROVIDER).strip()
    return chosen.lower() if chosen.lower() in IMPLEMENTED_PROVIDERS else None


def _credential(settings, provider: str) -> tuple[str, str]:
    """The key and default model for the resolved provider.

    Vendor selection lives here rather than at the call site: everything above
    this function speaks `QueryInterpreter`, and only `interpret_<vendor>.py`
    knows a wire format.
    """
    if provider == "anthropic":
        return settings.anthropic_api_key, "claude-opus-5"
    return settings.gemini_api_key, "gemini-3.1-flash-lite"


def build_interpreter(settings, allowed_categories: Sequence[str]) -> QueryInterpreter:
    """Pick an implementation at boot and say which one won.

    Requires BOTH the switch and a key for the selected provider: a key alone
    must not start a service calling out, and the switch alone has nothing to
    call with. Mirrors `_build_index`'s shape — decide once, log the decision,
    never re-check per request.
    """
    provider = resolve_provider(settings)
    if provider is None:
        # Named, not shrugged at: a provider this service cannot call is a
        # configuration mistake, and the value has to appear or nobody can see
        # which of the two settings carried it.
        logger.warning(
            "search: query interpretation OFF — no implemented provider "
            "(AI_PROVIDER=%r, QUERY_AI_PROVIDER=%r; implemented: %s)",
            settings.ai_provider,
            settings.query_ai_provider,
            ", ".join(IMPLEMENTED_PROVIDERS),
        )
        return NullInterpreter()

    api_key, default_model = _credential(settings, provider)
    if not (settings.query_ai_enabled and api_key):
        logger.info(
            "search: query interpretation OFF (enabled=%s, provider=%s, key=%s)",
            settings.query_ai_enabled,
            provider,
            bool(api_key),
        )
        return NullInterpreter()

    # An unset model var means "whatever this provider's default is" — sending a
    # claude-* id to Gemini (or the reverse) is an instant 404, so the default has
    # to follow the provider rather than being one shared string.
    model = settings.query_ai_model or default_model
    system = build_system_prompt(allowed_categories)

    inner: QueryInterpreter
    if provider == "anthropic":
        from .interpret_anthropic import AnthropicInterpreter

        inner = AnthropicInterpreter(
            api_key=api_key, model=model, system=system, timeout=settings.query_ai_timeout
        )
    else:
        from .interpret_gemini import GeminiInterpreter

        inner = GeminiInterpreter(
            api_key=api_key, model=model, system=system, timeout=settings.query_ai_timeout
        )

    logger.info("search: query interpretation ON (provider=%s, model=%s)", provider, model)
    return CachingInterpreter(inner)


def build_system_prompt(allowed_categories: Sequence[str]) -> str:
    """The instruction, with the catalog's real categories inlined.

    Deriving the allow-list from the live catalog rather than hard-coding it means
    it can never drift from what the ranker is able to boost, and it widens on its
    own as the crawler adds categories.
    """
    listed = ", ".join(sorted(allowed_categories))
    return (
        "You expand newsletter-discovery search queries.\n\n"
        "Given a query, return the words that would appear in the name, description, "
        "or category of a newsletter about the same subject — NOT synonyms of the "
        "query itself.\n\n"
        "Return ALL FIVE of these fields every time:\n"
        "- understood: false when the query is gibberish, or a person's name or "
        "proper noun that implies no subject matter.\n"
        "- meaning: a one-line gloss of what the query refers to.\n"
        "- terms: 3-8 lowercase single words. Never include a word from the query.\n"
        f"- categories: 0-2, chosen ONLY from this list: {listed}\n"
        "- confidence: 0.0-1.0, how sure you are of this answer.\n\n"
        'Example — "jordans": meaning "Air Jordan basketball sneakers by Nike", '
        'terms ["sneakers","shoes","streetwear","footwear","fashion"], '
        'categories ["fashion"], confidence 0.9.'
    )
