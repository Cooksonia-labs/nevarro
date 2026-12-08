from app.signup import SignupOutcome, attempt_signup


class FakeHttp:
    def __init__(self, status: int = 200, raises: bool = False) -> None:
        self.status = status
        self.raises = raises
        self.calls: list[tuple[str, dict, bool]] = []

    def __call__(self, url: str, data: dict, timeout: float, *, as_json: bool = False) -> int:
        self.calls.append((url, data, as_json))
        if self.raises:
            raise RuntimeError("network down")
        return self.status


def test_pending_when_not_live():
    # A handler exists and simply was not run. Nothing failed and nothing is
    # missing, so this is PENDING and specifically *not* NO_HANDLER — reporting
    # a structural absence we never checked for would make every dev and CI run
    # look like a catalog with no handlers at all.
    http = FakeHttp(200)
    out = attempt_signup("substack", "foo.substack.com", "u@nevarroapp.com", http, live=False)
    assert out == SignupOutcome.PENDING
    assert http.calls == []  # no network when not live


def test_unsupported_provider_reports_no_handler():
    # beehiiv needs a per-publication id, so there is no public path to try.
    # Structural and the same tomorrow: never retry, never alert.
    http = FakeHttp(200)
    out = attempt_signup("beehiiv", "x.beehiiv.com", "u@nevarroapp.com", http, live=True)
    assert out == SignupOutcome.NO_HANDLER
    assert http.calls == []  # we don't have a programmatic path for beehiiv


def test_no_handler_reported_even_when_not_live():
    # `live` gates the network call, not the question of whether a path exists.
    # An unsupported provider is unsupported either way, and answering PENDING
    # here would hide a permanent condition behind a temporary-sounding one.
    http = FakeHttp(200)
    out = attempt_signup("beehiiv", "x.beehiiv.com", "u@nevarroapp.com", http, live=False)
    assert out == SignupOutcome.NO_HANDLER
    assert http.calls == []


def test_substack_live_success():
    http = FakeHttp(200)
    out = attempt_signup("substack", "foo.substack.com", "u@nevarroapp.com", http, live=True)
    assert out == SignupOutcome.SUBSCRIBED
    assert http.calls[0][0] == "https://foo.substack.com/api/v1/free"
    assert http.calls[0][1]["email"] == "u@nevarroapp.com"


def test_substack_live_non2xx_is_attempt_failed():
    # This is the case the split exists for. It used to return PENDING, which is
    # what a provider with no handler returns — so a Substack handler that had
    # stopped working was indistinguishable from Substack never having had one,
    # across 26% of the catalog.
    http = FakeHttp(403)
    out = attempt_signup("substack", "foo.substack.com", "u@nevarroapp.com", http, live=True)
    assert out == SignupOutcome.ATTEMPT_FAILED
    assert len(http.calls) == 1  # it really was attempted


def test_substack_network_error_is_attempt_failed():
    out = attempt_signup(
        "substack", "foo.substack.com", "u@nevarroapp.com", FakeHttp(raises=True), live=True
    )
    assert out == SignupOutcome.ATTEMPT_FAILED


def test_ghost_live_success_posts_json_magic_link():
    http = FakeHttp(201)
    out = attempt_signup("ghost", "blog.example.com", "u@nevarroapp.com", http, live=True)
    assert out == SignupOutcome.SUBSCRIBED
    url, data, as_json = http.calls[0]
    assert url == "https://blog.example.com/members/api/send-magic-link/"
    assert data == {"email": "u@nevarroapp.com", "emailType": "subscribe"}
    assert as_json is True  # Ghost requires a JSON body


def test_ghost_live_failure_is_attempt_failed():
    out = attempt_signup("ghost", "blog.example.com", "u@nevarroapp.com", FakeHttp(500), live=True)
    assert out == SignupOutcome.ATTEMPT_FAILED


def test_wire_values_are_the_cross_service_contract():
    """These strings are an API, not an implementation detail.

    `normalizeOutcome` in apps/api/src/services/subscriptions/provider-signup.ts
    switches on them literally and falls through to `unavailable` for anything it
    does not recognise. So renaming a value here without renaming it there does
    not break a build or fail a type check — it silently reports a working search
    service as unreachable, for every subscribe.

    Nothing else in either repo pins them, so this does.
    """
    assert SignupOutcome.SUBSCRIBED.value == "subscribed"
    assert SignupOutcome.NO_HANDLER.value == "no_handler"
    assert SignupOutcome.ATTEMPT_FAILED.value == "attempt_failed"
    assert SignupOutcome.PENDING.value == "signup_pending"


def test_every_outcome_is_reachable_and_distinct():
    """The whole point is that these four are told apart, so pin that directly.

    A regression that collapsed any two back together — the state this change
    exists to leave — would pass every test above that asserts one value at a
    time, because each would still be *a* correct answer for its own case.
    """
    http_ok = FakeHttp(200)
    outcomes = {
        attempt_signup("substack", "d.substack.com", "u@nevarroapp.com", http_ok, live=True),
        attempt_signup("substack", "d.substack.com", "u@nevarroapp.com", FakeHttp(403), live=True),
        attempt_signup("beehiiv", "d.beehiiv.com", "u@nevarroapp.com", FakeHttp(200), live=True),
        attempt_signup("substack", "d.substack.com", "u@nevarroapp.com", FakeHttp(200), live=False),
    }
    assert outcomes == {
        SignupOutcome.SUBSCRIBED,
        SignupOutcome.ATTEMPT_FAILED,
        SignupOutcome.NO_HANDLER,
        SignupOutcome.PENDING,
    }


def test_endpoint_host_prefers_a_platform_signup_url_over_the_display_domain():
    """A row's `domain` is its id — Chip Huyen's row stays `huyenchip.com` while
    the newsletter lives on `chiphuyen.substack.com`. Posting the subscribe to the
    display domain 404s."""
    from app.signup import endpoint_host

    assert endpoint_host("huyenchip.com", "https://chiphuyen.substack.com/") == "chiphuyen.substack.com"
    assert endpoint_host("nextdraft.com", "https://managingeditor.substack.com/") == "managingeditor.substack.com"


def test_endpoint_host_keeps_the_domain_for_a_custom_domain_publication():
    """A custom-domain Substack serves `/api/v1/free` on its own host, and a
    signup_url that is just the site's own page must not override the domain."""
    from app.signup import endpoint_host

    assert endpoint_host("garbageday.email", "https://garbageday.email/") == "garbageday.email"
    assert endpoint_host("thefp.com", "https://www.thefp.com/subscribe") == "thefp.com"
    assert endpoint_host("foo.com", None) == "foo.com"
    assert endpoint_host("foo.com", "not a url") == "foo.com"


def test_attempt_signup_posts_to_the_signup_url_host():
    """The whole point: the live POST goes to the platform host, not the id."""
    seen: list[str] = []

    def http(url: str, data: dict, timeout: float, *, as_json: bool = False) -> int:
        seen.append(url)
        return 200

    out = attempt_signup(
        "substack", "huyenchip.com", "u@nevarroapp.com", http, live=True,
        signup_url="https://chiphuyen.substack.com/",
    )
    assert out == SignupOutcome.SUBSCRIBED
    assert seen == ["https://chiphuyen.substack.com/api/v1/free"]
