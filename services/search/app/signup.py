"""Provider auto-signup — actually subscribing the user to a newsletter.

When the user clicks Subscribe there is **no forwarding-address step**: the
service signs the user's Nevarro inbound address up with the provider behind the
scenes. Programmatic subscribe only works where a provider exposes a public,
no-auth subscribe path, so providers are pluggable via `_PROVIDER_HANDLERS`:

- **Substack** — `POST /api/v1/free` (form). A 2xx subscribes immediately.
- **Ghost** — `POST /members/api/send-magic-link/` (JSON) triggers the subscribe;
  the confirmation lands in the user's Nevarro inbox.

Providers without a derivable public path (beehiiv/ConvertKit/Buttondown need
per-publication ids or keys) return NO_HANDLER — the UI hands the user a
prefilled signup link to finish once, exactly as before. We never report
SUBSCRIBED for a call that didn't return success.

Live network calls are gated behind `Settings.signup_live` (off by default), so
dev and CI never fire real subscribes; the strategy logic is unit-tested with a
fake HTTP client.
"""

from __future__ import annotations

from collections.abc import Callable
from enum import Enum
from typing import Protocol
from urllib.parse import urlparse


class SignupOutcome(str, Enum):
    """What actually happened when we tried to subscribe the user.

    `PENDING` used to absorb all three of the non-success cases, which made the
    one question worth asking unanswerable: *do the handlers work at all?* A
    Substack publication with every precondition satisfied came back `PENDING`,
    and that is indistinguishable from Substack having no handler — so a broken
    handler covering 26% of the catalog would look exactly like normal operation.

    They are three different situations with three different responses, so they
    are three values:
    """

    SUBSCRIBED = "subscribed"  # the provider accepted the subscribe
    NO_HANDLER = "no_handler"  # structural — this provider has no public path
    ATTEMPT_FAILED = "attempt_failed"  # a handler ran and the provider said no
    PENDING = "signup_pending"  # nothing was attempted, or we await the user


class HttpPost(Protocol):
    def __call__(
        self, url: str, data: dict[str, str], timeout: float, *, as_json: bool = False
    ) -> int:
        """POST form-encoded (or JSON) data, return the HTTP status code."""
        ...


def _substack_subscribe(domain: str, email: str, http: HttpPost) -> SignupOutcome:
    # Substack publications expose a free-subscribe endpoint that accepts an
    # email without auth. A 2xx means the subscribe was accepted.
    url = f"https://{domain}/api/v1/free"
    try:
        status = http(url, {"email": email, "first_url": f"https://{domain}"}, 10.0)
    except Exception:
        return SignupOutcome.ATTEMPT_FAILED
    return SignupOutcome.SUBSCRIBED if 200 <= status < 300 else SignupOutcome.ATTEMPT_FAILED


def _ghost_subscribe(domain: str, email: str, http: HttpPost) -> SignupOutcome:
    # Ghost's members API exposes a public send-magic-link endpoint; emailType
    # "subscribe" triggers signup. A 2xx means the trigger was accepted (the
    # confirmation email lands in the user's Nevarro inbox).
    url = f"https://{domain}/members/api/send-magic-link/"
    try:
        status = http(url, {"email": email, "emailType": "subscribe"}, 10.0, as_json=True)
    except Exception:
        return SignupOutcome.ATTEMPT_FAILED
    return SignupOutcome.SUBSCRIBED if 200 <= status < 300 else SignupOutcome.ATTEMPT_FAILED


# Providers we can subscribe to programmatically without per-publication secrets.
_PROVIDER_HANDLERS: dict[str, Callable[[str, str, HttpPost], SignupOutcome]] = {
    "substack": _substack_subscribe,
    "ghost": _ghost_subscribe,
}


# Platform hosts whose subscribe endpoint is derivable from the host itself.
_ENDPOINT_HOST_SUFFIXES = ("substack.com", "ghost.io")


def endpoint_host(domain: str, signup_url: str | None) -> str:
    """The host to build the subscribe endpoint on.

    A catalog row's `domain` is its **id and display domain**, which is not always
    where the newsletter is hosted: Chip Huyen's newsletter lives at
    `chiphuyen.substack.com` while the row's domain stays `huyenchip.com`. Posting
    to `https://huyenchip.com/api/v1/free` 404s. When the row's verified
    `signup_url` points at a platform host, that host is the endpoint; otherwise
    the domain still is (a custom-domain Substack serves the API on its own host).
    """
    if not signup_url:
        return domain
    host = urlparse(signup_url).netloc.split("@")[-1].split(":")[0].lower()
    if not host:
        return domain
    on_platform = any(host == s or host.endswith("." + s) for s in _ENDPOINT_HOST_SUFFIXES)
    return host if on_platform else domain


def attempt_signup(
    provider: str,
    domain: str,
    email: str,
    http: HttpPost,
    *,
    live: bool,
    signup_url: str | None = None,
) -> SignupOutcome:
    """Try to subscribe `email` to the newsletter at `domain`.

    The three non-success answers are distinct, and which one you get says what
    to do about it:

    - **NO_HANDLER** — no public path exists for this provider. Structural, and
      the same tomorrow: never retry, and never alert on it. This is the common
      case and it is not a fault.
    - **ATTEMPT_FAILED** — a handler ran and the provider refused or errored.
      This one is worth an alert: it is the only outcome that can mean *our*
      code is broken rather than the world being the way it is.
    - **PENDING** — nothing was attempted (live subscribes off), or the provider
      accepted a double-opt-in and is waiting on the user.

    `live is False` yields PENDING rather than NO_HANDLER even when a handler
    exists: nothing was tried, so nothing failed and nothing is missing. Reading
    it as NO_HANDLER would make dev and CI look like a catalog with no handlers
    at all.

    Note what does **not** change with the outcome: the caller still returns a
    `signupUrl`, so the user keeps the handoff link in every case. This function
    reports; it does not decide what the user sees.
    """
    handler = _PROVIDER_HANDLERS.get(provider)
    if handler is None:
        return SignupOutcome.NO_HANDLER
    if not live:
        return SignupOutcome.PENDING
    return handler(endpoint_host(domain, signup_url), email, http)
