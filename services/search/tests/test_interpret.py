"""Query interpretation — learning what the lexicon doesn't already know.

Hermetic throughout: `NullInterpreter` is the configured default and
`FakeInterpreter` covers every logic path, so nothing here needs a credential or
touches the network. The one thing that cannot be tested locally is the wire call
itself; `AnthropicInterpreter` is deliberately thin for that reason — its whole
body is one SDK call plus a catch-everything, and the validation that would
otherwise live in it is in `sanitize`, which is pure and fully covered below.
"""

from __future__ import annotations

import pytest

from app.interpret import (
    CachingInterpreter,
    FakeInterpreter,
    Interpretation,
    NullInterpreter,
    build_interpreter,
    build_system_prompt,
    sanitize,
    to_entry,
)
from app.lexicon import Lexicon, build_lexicon, negative_entry
from app.ratelimit import FixedWindowLimiter
from app.rewrite import rewrite_query

CATEGORIES = ["fashion", "politics", "tech"]


def _answer(**kw) -> Interpretation:
    base = dict(
        understood=True,
        meaning="Air Jordan sneakers",
        terms=("sneakers", "shoes", "streetwear"),
        categories=("fashion",),
        confidence=0.9,
    )
    base.update(kw)
    return Interpretation(**base)  # type: ignore[arg-type]


# --- configuration: off unless BOTH the switch and the key are set ----------


class _Settings:
    def __init__(
        self,
        enabled=False,
        # Both default to "" as the real Settings fields do. A non-empty default
        # here would make QUERY_AI_PROVIDER always win and hide AI_PROVIDER
        # entirely — which it did, and it failed five tests until fixed.
        provider="",
        shared_provider="",
        gemini_key="",
        anthropic_key="",
        model="",
        timeout=30.0,
    ):
        self.query_ai_enabled = enabled
        # `provider` is the search-only override (QUERY_AI_PROVIDER);
        # `shared_provider` is the platform-wide AI_PROVIDER.
        self.query_ai_provider = provider
        self.ai_provider = shared_provider
        self.gemini_api_key = gemini_key
        self.anthropic_api_key = anthropic_key
        self.query_ai_model = model
        self.query_ai_timeout = timeout


@pytest.mark.parametrize(
    "enabled,gemini_key",
    [(False, ""), (False, "k"), (True, "")],
)
def test_interpretation_is_off_without_both_the_switch_and_a_key(enabled, gemini_key) -> None:
    """A key alone must not start a service calling out, and the switch alone has
    nothing to call with. This is also what keeps CI from ever making a request."""
    settings = _Settings(enabled=enabled, gemini_key=gemini_key)
    interpreter = build_interpreter(settings, CATEGORIES)
    assert isinstance(interpreter, NullInterpreter)
    assert interpreter.interpret("jordans") is None


def test_a_key_for_the_OTHER_provider_does_not_arm_it() -> None:
    """The exact shape of the real deployment: a config naming one vendor with
    only the other vendor's key on hand. Only the selected provider's credential
    counts, so a stray key can never silently arm the wrong vendor."""
    anthropic_only = _Settings(enabled=True, provider="gemini", anthropic_key="sk-ant-xxx")
    assert isinstance(build_interpreter(anthropic_only, CATEGORIES), NullInterpreter)

    gemini_only = _Settings(enabled=True, provider="anthropic", gemini_key="AIza-xxx")
    assert isinstance(build_interpreter(gemini_only, CATEGORIES), NullInterpreter)


@pytest.mark.parametrize(
    "provider,key_field,expected",
    [
        ("gemini", "gemini_key", "GeminiInterpreter"),
        ("anthropic", "anthropic_key", "AnthropicInterpreter"),
    ],
)
def test_the_configured_provider_is_the_one_built(provider, key_field, expected) -> None:
    settings = _Settings(enabled=True, provider=provider, **{key_field: "test-key"})
    built = build_interpreter(settings, CATEGORIES)
    assert isinstance(built, CachingInterpreter)
    assert type(built._inner).__name__ == expected


def test_the_default_model_follows_the_provider() -> None:
    """A claude-* id sent to Gemini is an instant 404 and vice versa, so an unset
    QUERY_AI_MODEL must resolve per provider rather than to one shared string."""
    gem = build_interpreter(_Settings(enabled=True, provider="gemini", gemini_key="k"), CATEGORIES)
    ant = build_interpreter(
        _Settings(enabled=True, provider="anthropic", anthropic_key="k"), CATEGORIES
    )
    assert gem._inner._model.startswith("gemini-")
    assert ant._inner._model.startswith("claude-")


def test_an_explicit_model_overrides_the_provider_default() -> None:
    settings = _Settings(enabled=True, provider="gemini", gemini_key="k", model="gemini-3.1-pro")
    assert build_interpreter(settings, CATEGORIES)._inner._model == "gemini-3.1-pro"


def test_a_provider_error_message_never_carries_the_key() -> None:
    """A provider error body can echo the request, and a request is one plausible
    place for a key to appear — the log line carries the exception text, so
    scrubbing has to happen before it gets there."""
    from app.interpret_http import scrub

    secret = "AIza-super-secret-value"
    message = f"400 from https://api.example/v1?key={secret}"
    assert secret not in scrub(message, secret)
    assert "***" in scrub(message, secret)


def test_neither_provider_puts_the_key_in_a_url() -> None:
    """Both APIs accept the key as a query parameter. Sending it that way would
    put the credential into every URL that could later appear in an error, a
    redirect, or a proxy log — so both providers use a header instead.

    Asserted on the endpoint CONSTANT, not by scanning the source: both modules
    explain this rule in prose, and a text scan would trip on the explanation
    rather than on the code."""
    from app.interpret_anthropic import _ENDPOINT as anthropic_endpoint
    from app.interpret_gemini import _ENDPOINT as gemini_endpoint

    for endpoint in (gemini_endpoint, anthropic_endpoint):
        assert "?" not in endpoint, endpoint
        assert "key" not in endpoint.lower().split("/")[-1], endpoint


def test_the_interpreters_need_no_vendor_sdk() -> None:
    """google-genai requires pydantic>=2.12.5 against this service's pinned
    2.10.4 — a ResolutionImpossible that makes the whole requirements file
    uninstallable, so neither provider may import a vendor SDK."""
    import inspect

    from app import interpret_anthropic, interpret_gemini

    for module in (interpret_gemini, interpret_anthropic):
        src = inspect.getsource(module)
        for banned in ("import anthropic", "from google", "import google"):
            assert banned not in src, f"{module.__name__} imports an SDK: {banned}"


def test_the_system_prompt_lists_only_real_catalog_categories() -> None:
    """The allow-list is derived from the live catalog, so a hint can never name a
    category nothing carries — and it widens on its own as the crawler adds them."""
    prompt = build_system_prompt(CATEGORIES)
    for category in CATEGORIES:
        assert category in prompt
    assert "gardening" not in prompt


# --- sanitize: the model constrains shape, we constrain content -------------


def test_a_usable_answer_survives() -> None:
    clean = sanitize(_answer(), "jordans", CATEGORIES)
    assert clean is not None
    assert clean.terms == ("sneakers", "shoes", "streetwear")
    assert clean.categories == ("fashion",)


def test_a_category_the_catalog_lacks_is_dropped() -> None:
    """A hint naming a category no newsletter carries can never boost anything —
    it would look like it worked while doing nothing."""
    clean = sanitize(_answer(categories=("fashion", "gardening")), "jordans", CATEGORIES)
    assert clean is not None
    assert clean.categories == ("fashion",)


def test_a_term_echoing_the_query_is_dropped() -> None:
    """An expansion term repeating the query adds no information while doubling
    that word's weight on the expansion leg."""
    clean = sanitize(_answer(terms=("jordans", "sneakers")), "jordans", CATEGORIES)
    assert clean is not None
    assert "jordans" not in clean.terms
    assert "sneakers" in clean.terms


def test_low_confidence_is_rejected() -> None:
    assert sanitize(_answer(confidence=0.2), "jordans", CATEGORIES) is None


def test_understood_false_is_rejected() -> None:
    assert sanitize(_answer(understood=False), "winston jones", CATEGORIES) is None


def test_an_answer_with_nothing_usable_left_is_rejected() -> None:
    """Every term echoed the query and every category was invented — after
    sanitising there is nothing to add, so it must not become an entry."""
    answer = _answer(terms=("jordans",), categories=("gardening",))
    assert sanitize(answer, "jordans", CATEGORIES) is None


def test_terms_are_tokenized_and_capped() -> None:
    answer = _answer(terms=tuple(f"term{i}" for i in range(20)) + ("grand prix",))
    clean = sanitize(answer, "f1x", CATEGORIES)
    assert clean is not None
    assert len(clean.terms) <= 8
    assert all(" " not in t for t in clean.terms)


def test_a_learned_entry_is_marked_as_ai_authored() -> None:
    """`source="ai"` is the review queue — a human can audit, promote, or delete
    what the model taught the ranker."""
    entry = to_entry("jordans", _answer())
    assert entry.key == "jordans"
    assert entry.source == "ai"
    assert entry.resolves


# --- caching: the call rate is the property that matters --------------------


def test_an_identical_query_is_only_asked_about_once() -> None:
    fake = FakeInterpreter({"jordans": _answer()})
    caching = CachingInterpreter(fake)
    assert caching.interpret("jordans") is not None
    assert caching.interpret("jordans") is not None
    assert caching.interpret("JORDANS  ") is not None  # normalized to the same key
    assert fake.calls == ["jordans"]


def test_a_declined_query_is_also_only_asked_about_once() -> None:
    """The negative half is the important one: a query the model declined is
    exactly the one a retry loop would ask about forever."""
    fake = FakeInterpreter({})  # returns None for everything
    caching = CachingInterpreter(fake)
    assert caching.interpret("winston jones") is None
    assert caching.interpret("winston jones") is None
    assert fake.calls == ["winston jones"]


def test_the_global_rate_ceiling_stops_a_spend_runaway() -> None:
    """Keyed on a constant, so it is a ceiling on the whole service rather than
    fairness between callers."""
    fake = FakeInterpreter({})
    caching = CachingInterpreter(fake, limiter=FixedWindowLimiter(2, 60.0))
    for i in range(5):
        caching.interpret(f"query {i}")
    assert len(fake.calls) == 2


def test_an_expired_cache_entry_is_asked_again() -> None:
    fake = FakeInterpreter({"jordans": _answer()})
    caching = CachingInterpreter(fake, ttl_s=0.0)
    caching.interpret("jordans")
    caching.interpret("jordans")
    assert len(fake.calls) == 2


# --- the write-back closes the loop -----------------------------------------


def test_a_learned_entry_is_live_on_the_next_rewrite() -> None:
    """The index holds a reference to the Lexicon, so a learned entry changes
    ranking on the very next search with no rebuild."""
    lexicon = Lexicon()
    assert rewrite_query("jordans", lexicon).expansion_terms == ()

    clean = sanitize(_answer(), "jordans", CATEGORIES)
    assert clean is not None
    lexicon.add(to_entry("jordans", clean))

    rw = rewrite_query("jordans", lexicon)
    assert "sneakers" in rw.expansion_terms
    assert rw.category_hints == ("fashion",)


def test_a_negative_entry_stops_the_query_being_asked_about_again() -> None:
    """This is the clause that decays the call rate to zero: the trigger checks
    `matched_keys`, and a negative entry fills it in permanently."""
    lexicon = build_lexicon([negative_entry("winston jones")])
    rw = rewrite_query("winston jones", lexicon)
    assert rw.matched_keys == ("winston jones",)
    assert rw.expansion_terms == ()  # matched, but contributes nothing


def test_the_fake_interpreter_records_what_it_was_asked() -> None:
    """Positive control on the double — a test asserting `calls == [...]` proves
    nothing if the fake never records."""
    fake = FakeInterpreter({"a": _answer()})
    fake.interpret("a")
    fake.interpret("b")
    assert fake.calls == ["a", "b"]


# --- the trigger: when a model call is actually worth making -----------------
#
# This is the money decision. Every guard below exists to make the steady-state
# call rate approach zero, so each one is asserted separately rather than through
# a single happy-path request.


class _Background:
    """Stand-in for FastAPI's BackgroundTasks — records instead of running."""

    def __init__(self) -> None:
        self.tasks: list[tuple] = []

    def add_task(self, fn, *args) -> None:
        self.tasks.append((fn, args))


class _Hit:
    def __init__(self, score: float) -> None:
        self.score = score


def _arm(monkeypatch):
    """Point main at a fake interpreter so the trigger is reachable at all."""
    from app import main

    fake = FakeInterpreter({})
    monkeypatch.setattr(main, "_interpreter", CachingInterpreter(fake))
    return main, fake


def test_nothing_is_scheduled_while_interpretation_is_off(monkeypatch) -> None:
    from app import main

    monkeypatch.setattr(main, "_interpreter", NullInterpreter())
    bg = _Background()
    main._schedule_interpretation(bg, "zzzznotathing", [])
    assert bg.tasks == []


def test_a_weak_unknown_query_is_scheduled(monkeypatch) -> None:
    main, _ = _arm(monkeypatch)
    bg = _Background()
    main._schedule_interpretation(bg, "birkenstocks", [])
    assert len(bg.tasks) == 1


def test_a_query_the_lexicon_already_knows_is_never_asked_about(monkeypatch) -> None:
    """THE clause that decays the call rate to zero. 'jordans' is in the seed
    lexicon, so no amount of weak results should buy a model call."""
    main, _ = _arm(monkeypatch)
    bg = _Background()
    main._schedule_interpretation(bg, "jordans", [])
    assert bg.tasks == []


def test_a_query_already_asked_about_is_never_asked_again(monkeypatch) -> None:
    """A negative entry matches, so `matched_keys` is non-empty and the trigger
    declines — even though the query still returns nothing."""
    main, _ = _arm(monkeypatch)
    main._lexicon.add(negative_entry("winston jones"))
    try:
        bg = _Background()
        main._schedule_interpretation(bg, "winston jones", [])
        assert bg.tasks == []
    finally:
        main._lexicon._entries.pop("winston jones", None)


def test_a_one_or_two_character_query_is_never_scheduled(monkeypatch) -> None:
    """Always mid-typing; the debounced search box fires on a single character."""
    main, _ = _arm(monkeypatch)
    for query in ("a", "ab"):
        bg = _Background()
        main._schedule_interpretation(bg, query, [])
        assert bg.tasks == [], query


def test_a_query_the_deterministic_path_answered_well_is_not_scheduled(monkeypatch) -> None:
    main, _ = _arm(monkeypatch)
    bg = _Background()
    strong = [_Hit(0.9), _Hit(0.8), _Hit(0.7), _Hit(0.6), _Hit(0.5)]
    main._schedule_interpretation(bg, "birkenstocks", strong)
    assert bg.tasks == []


def test_many_but_uniformly_weak_results_still_schedule(monkeypatch) -> None:
    """Count alone is not health — a page of near-misses is still a failed search."""
    main, _ = _arm(monkeypatch)
    bg = _Background()
    weak = [_Hit(0.10) for _ in range(20)]
    main._schedule_interpretation(bg, "birkenstocks", weak)
    assert len(bg.tasks) == 1


def test_learning_writes_the_entry_and_never_raises(monkeypatch) -> None:
    from app import main

    monkeypatch.setattr(
        main, "_interpreter", FakeInterpreter({"birkenstocks": _answer(categories=("fashion",))})
    )
    try:
        main._interpret_and_learn("birkenstocks")
        entry = main._lexicon.get("birkenstocks")
        assert entry is not None and entry.source == "ai"
        assert "sneakers" in entry.terms
    finally:
        main._lexicon._entries.pop("birkenstocks", None)


def test_a_declined_query_is_remembered_as_a_negative_entry(monkeypatch) -> None:
    """Otherwise the same unanswerable query is paid for on every search."""
    from app import main

    monkeypatch.setattr(main, "_interpreter", FakeInterpreter({}))
    try:
        main._interpret_and_learn("winston jones")
        entry = main._lexicon.get("winston jones")
        assert entry is not None
        assert entry.resolves is False
    finally:
        main._lexicon._entries.pop("winston jones", None)


def test_a_raising_interpreter_never_escapes(monkeypatch) -> None:
    """The response has already been sent; a failure here must reach nobody."""
    from app import main

    class _Boom:
        def interpret(self, query):
            raise RuntimeError("upstream is down")

    monkeypatch.setattr(main, "_interpreter", _Boom())
    main._interpret_and_learn("birkenstocks")  # must not raise


def test_the_anonymous_endpoint_never_interprets() -> None:
    """`/discover/public` takes no session, so a model call behind it would let an
    unauthenticated request spend money. Asserted on the source of the handler so
    it cannot be wired in later by accident."""
    import inspect

    from app import main

    assert "_schedule_interpretation" not in inspect.getsource(main.discover_public)
    assert "_schedule_interpretation" in inspect.getsource(main.discover)


def test_the_prompt_and_the_validator_use_the_same_category_list() -> None:
    """One source for both. If the prompt offers a category the validator drops,
    the model is told it is valid and then has it silently discarded — and
    `uncategorized` is exactly that case: it is the crawler's fallback for rows it
    could not classify, so hinting it ranks the unclassified pile."""
    from app import main

    categories = main._catalog_categories()
    assert "uncategorized" not in categories
    assert categories, "the seed catalog has categories; an empty list means a bad query"

    prompt = build_system_prompt(categories)
    assert "uncategorized" not in prompt
    # Anything the prompt offers must survive the validator.
    for category in categories:
        clean = sanitize(
            Interpretation(True, "m", ("someterm",), (category,), 0.9), "zzz", categories
        )
        assert clean is not None and clean.categories == (category,)


def test_the_prompt_demands_every_field_the_validator_reads() -> None:
    """The bug this catches, found by a live call in G3: the prompt enumerated
    `terms`, `categories` and `understood` but not `meaning` or `confidence`, so
    the model omitted them, they defaulted to ''/0.0, and the confidence gate in
    `sanitize()` rejected EVERY answer. Armed, that spends a real API call per
    query, discards the answer, and never grows the lexicon — silently."""
    prompt = build_system_prompt(CATEGORIES)
    # Asserted on the bullet form, not on the bare word: the prompt's worked
    # example also mentions every field, so `field in prompt` passes even with
    # the enumeration deleted — the first version of this test did exactly that.
    for field in ("understood", "meaning", "terms", "categories", "confidence"):
        assert f"- {field}:" in prompt, f"{field} is not demanded as a field"


def test_the_gemini_response_schema_requires_every_field() -> None:
    """Same failure from the other side. Marking a field optional lets the model
    answer without it."""
    from app.interpret_gemini import _RESPONSE_SCHEMA

    fields = {"understood", "meaning", "terms", "categories", "confidence"}
    assert set(_RESPONSE_SCHEMA["properties"]) == fields
    assert set(_RESPONSE_SCHEMA["required"]) == fields


def test_an_answer_missing_confidence_is_rejected_not_silently_downgraded() -> None:
    """Pins the actual observed shape: good terms and a good category, but no
    confidence. It must NOT sneak through as a low-confidence entry."""
    answer = Interpretation(
        understood=True, meaning="", terms=("sandals", "footwear"),
        categories=("fashion",), confidence=0.0,
    )
    assert sanitize(answer, "birkenstocks", CATEGORIES) is None


def test_weakness_is_judged_before_the_live_blend() -> None:
    """The production bug G3 found. `/discover` blends live web results in after
    the catalog search, and `live_discovery.blend()` scores those POSITIONALLY
    (`base * 0.9 - i * 0.001`) — the score says nothing about match quality.

    Measured after the blend, a query the catalog cannot answer at all still
    arrives as a full page of ~0.45 hits and reads as "answered well", so the
    trigger never fires and the service never learns. Observed live: the query
    `birkenstocks` returned ten hits scoring 0.450 down to 0.441 while the
    catalog matched nothing, and `lexicon_size` stayed at 24.

    Asserted on the handler's source because the ordering — capture, then blend,
    then schedule with the captured value — IS the fix; a behavioural test would
    need the live leg stubbed and would pass for the wrong reason if the argument
    were silently swapped back.
    """
    import inspect

    from app import main

    src = inspect.getsource(main.discover)
    capture = src.index("catalog_hits = list(hits)")
    blend = src.index("_blend_live_web(")
    schedule = src.index("_schedule_interpretation(background, q, catalog_hits)")

    assert capture < blend, "the catalog hits must be captured BEFORE the live blend"
    assert blend < schedule, "scheduling happens after the blend, on the captured hits"
    assert "_schedule_interpretation(background, q, hits)" not in src, (
        "scheduling on the post-blend hits is the bug: live scores are positional"
    )


def test_an_empty_catalog_result_still_schedules(monkeypatch) -> None:
    """The same failure at the trigger level: when the catalog matched nothing,
    the query must schedule regardless of how full the blended page looks."""
    from app import main

    monkeypatch.setattr(main, "_interpreter", CachingInterpreter(FakeInterpreter({})))
    bg = _Background()
    main._schedule_interpretation(bg, "birkenstocks", [])
    assert len(bg.tasks) == 1


# --- the counters must NAME the fault, not just move ------------------------
#
# The point of these five numbers is that a stalled stage identifies which of
# four indistinguishable states the service is in. So the tests reproduce the
# three failures this feature actually shipped and assert the funnel reads
# differently in each — a counter that merely increments would be decoration.


def _funnel() -> dict:
    from app.interpret import COUNTERS

    return COUNTERS.snapshot()


def _reset_counters():
    from app.interpret import COUNTERS

    COUNTERS.reset()
    return COUNTERS


def test_a_healthy_loop_narrows_at_every_stage(monkeypatch) -> None:
    from app import main

    _reset_counters()
    monkeypatch.setattr(
        main, "_interpreter", CachingInterpreter(FakeInterpreter({"birkenstocks": _answer()}))
    )
    try:
        bg = _Background()
        main._schedule_interpretation(bg, "birkenstocks", [])
        for fn, args in bg.tasks:
            fn(*args)
        f = _funnel()
        assert f["queries_evaluated"] == 1
        assert f["judged_weak"] == 1
        assert f["interpreter_called"] == 1
        assert f["answers_accepted"] == 1
        assert f["entries_written"] == 1
    finally:
        main._lexicon._entries.pop("birkenstocks", None)
        _reset_counters()


def test_bug_three_a_trigger_that_never_fires_is_visible(monkeypatch) -> None:
    """The live-blend bug: evaluated climbs, judged_weak stays 0. Ten seconds to
    read, versus the live investigation it actually took."""
    from app import main

    _reset_counters()
    monkeypatch.setattr(main, "_interpreter", CachingInterpreter(FakeInterpreter({})))
    try:
        strong = [_Hit(0.9), _Hit(0.8), _Hit(0.7), _Hit(0.6), _Hit(0.5)]
        for _ in range(5):
            main._schedule_interpretation(_Background(), "birkenstocks", strong)
        f = _funnel()
        assert f["queries_evaluated"] == 5
        assert f["judged_weak"] == 0, "a never-firing trigger must be readable here"
        assert f["interpreter_called"] == 0
    finally:
        _reset_counters()


def test_bugs_one_and_two_calling_and_discarding_is_visible(monkeypatch) -> None:
    """The missing-prompt-fields and confidence-gate bugs both produced the same
    shape: the model is reached, every answer is thrown away, and only negative
    entries get written. accepted 0 against called > 0 names it."""
    from app import main

    _reset_counters()
    # Exactly the observed shape: good terms and category, confidence 0.0.
    unusable = Interpretation(
        understood=True, meaning="", terms=("sandals", "footwear"),
        categories=("fashion",), confidence=0.0,
    )
    monkeypatch.setattr(
        main, "_interpreter", CachingInterpreter(FakeInterpreter({"birkenstocks": unusable}))
    )
    try:
        bg = _Background()
        main._schedule_interpretation(bg, "birkenstocks", [])
        for fn, args in bg.tasks:
            fn(*args)
        f = _funnel()
        assert f["judged_weak"] == 1
        assert f["interpreter_called"] == 1
        assert f["answers_accepted"] == 0, "discarded answers must be readable here"
        assert f["entries_written"] == 1, "a negative entry is still an entry"
    finally:
        main._lexicon._entries.pop("birkenstocks", None)
        _reset_counters()


def test_the_cache_keeps_a_repeat_query_off_the_model(monkeypatch) -> None:
    """interpreter_called is the spend counter, so it must not move on a cache
    hit even though the query was evaluated again."""
    from app import main
    from app.interpret import COUNTERS

    _reset_counters()
    caching = CachingInterpreter(FakeInterpreter({}))
    caching.interpret("winston jones")
    caching.interpret("winston jones")
    assert COUNTERS.snapshot()["interpreter_called"] == 1
    _reset_counters()


def test_health_exposes_exactly_the_five_documented_counters() -> None:
    from fastapi.testclient import TestClient

    from app.interpret import InterpretCounters
    from app.main import app

    body = TestClient(app).get("/health").json()
    for field in InterpretCounters.FIELDS:
        assert field in body, field
    assert len(InterpretCounters.FIELDS) == 5


def test_a_typo_cannot_create_a_phantom_counter() -> None:
    """Otherwise a misspelled bump silently records nothing and the funnel lies."""
    import pytest as _pytest

    from app.interpret import COUNTERS

    with _pytest.raises(KeyError):
        COUNTERS.bump("queries_evaluted")


# --- provider naming (G5) ----------------------------------------------------


def test_the_platform_wide_ai_provider_is_read() -> None:
    """One concept, one setting name. `apps/api` and the worker already read
    `AI_PROVIDER`; search reading a different name for the same choice is how a
    project-level variable ends up configuring two of three services."""
    from app.interpret import resolve_provider

    assert resolve_provider(_Settings(shared_provider="anthropic")) == "anthropic"
    assert resolve_provider(_Settings(shared_provider="gemini")) == "gemini"


def test_the_search_only_override_wins() -> None:
    """Specific beats shared, so search can be pinned without moving the api."""
    from app.interpret import resolve_provider

    settings = _Settings(provider="anthropic", shared_provider="gemini")
    assert resolve_provider(settings) == "anthropic"


def test_neither_set_falls_back_to_the_vendor_deployment_runs() -> None:
    from app.interpret import DEFAULT_PROVIDER, resolve_provider

    assert resolve_provider(_Settings()) == DEFAULT_PROVIDER == "gemini"


@pytest.mark.parametrize("value", ["fake", "openai", "gemeni", "GEMINI  "])
def test_an_unimplemented_provider_never_falls_through_to_a_live_vendor(value) -> None:
    """The reason this is a resolver and not an `if/else`.

    `fake` is a real, meaningful value of `AI_PROVIDER` in `apps/api` — it means
    'never call out'. The old code was `if provider == "anthropic": ... else:
    gemini`, so a shared variable set to `fake` would have started billable
    Gemini calls under the one setting chosen to prevent that. A typo did the
    same thing. Only a name we implement may select a vendor.

    Note `"GEMINI  "` must still resolve: case and stray whitespace are typing
    accidents, not different vendors.
    """
    from app.interpret import resolve_provider

    resolved = resolve_provider(_Settings(shared_provider=value))
    if value.strip().lower() in ("gemini", "anthropic"):
        assert resolved == value.strip().lower()
    else:
        assert resolved is None, f"{value!r} must not select a live vendor"


def test_an_unimplemented_provider_yields_a_null_interpreter() -> None:
    """Fail inert, with the key present — the switch on and a provider we cannot
    call must be off, not accidentally something else."""
    settings = _Settings(enabled=True, shared_provider="fake", gemini_key="k")
    assert isinstance(build_interpreter(settings, CATEGORIES), NullInterpreter)
