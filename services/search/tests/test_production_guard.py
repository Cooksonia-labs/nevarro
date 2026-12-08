"""The production configuration guard.

This service verifies the *same* session cookies the Node API issues, and its
``jwt_secret`` defaulted to the placeholder published in this repository with no
check of any kind. Deployed without it set, the service does not fail — it
accepts sessions forged with a public secret, quietly. These tests exist because
that failure mode has no symptom to notice.
"""

from __future__ import annotations

import pytest

from app.config import PLACEHOLDER_JWT_SECRET, Settings, assert_production_ready

GOOD_SECRET = "x" * 32
GOOD_ORIGIN = "https://nevarroapp.com"


def settings(**overrides) -> Settings:
    base = {
        "environment": "production",
        "jwt_secret": GOOD_SECRET,
        "web_origin": GOOD_ORIGIN,
    }
    base.update(overrides)
    return Settings(**base)


def test_accepts_a_valid_production_config() -> None:
    assert_production_ready(settings())


def test_rejects_the_published_placeholder_secret() -> None:
    with pytest.raises(RuntimeError, match="placeholder"):
        assert_production_ready(settings(jwt_secret=PLACEHOLDER_JWT_SECRET))


def test_rejects_a_secret_too_short_to_match_the_api() -> None:
    with pytest.raises(RuntimeError, match="at least 32 characters"):
        assert_production_ready(settings(jwt_secret="too-short"))


@pytest.mark.parametrize("origin", ["http://localhost:5173", "http://127.0.0.1:5173"])
def test_rejects_a_localhost_web_origin(origin: str) -> None:
    # Not a security hole like the secret, but silent in the same way: the wrong
    # origin blocks every browser call at CORS and the service logs nothing,
    # because it never sees the requests.
    with pytest.raises(RuntimeError, match="CORS"):
        assert_production_ready(settings(web_origin=origin))


def test_reports_every_problem_at_once() -> None:
    with pytest.raises(RuntimeError) as excinfo:
        assert_production_ready(
            settings(jwt_secret=PLACEHOLDER_JWT_SECRET, web_origin="http://localhost:5173")
        )
    message = str(excinfo.value)
    # One boot, one complete list — not a fix-and-redeploy loop.
    assert "JWT_SECRET" in message
    assert "WEB_ORIGIN" in message


def test_is_inert_outside_production() -> None:
    # Dev and CI run with the placeholder secret and a localhost origin by
    # design; arming the guard there would break every local run.
    assert_production_ready(
        Settings(
            environment="development",
            jwt_secret=PLACEHOLDER_JWT_SECRET,
            web_origin="http://localhost:5173",
        )
    )


def test_signup_live_off_is_allowed() -> None:
    # Deliberately a non-failure. Publisher signup being inert is a legitimate
    # soft-launch choice, not a reason to refuse to serve.
    assert_production_ready(settings(signup_live=False))


# ── F-8: a public key replaces the shared secret ───────────────────────────
def _public_pem() -> str:
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import ec

    return (
        ec.generate_private_key(ec.SECP256R1())
        .public_key()
        .public_bytes(serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo)
        .decode()
    )


def test_a_public_key_with_no_secret_is_a_valid_production_config() -> None:
    assert_production_ready(settings(jwt_secret="", jwt_public_key=_public_pem()))


def test_a_public_key_tolerates_the_untouched_placeholder() -> None:
    # The placeholder is refused for verification in production by hs256_secret.
    assert_production_ready(settings(jwt_secret=PLACEHOLDER_JWT_SECRET, jwt_public_key=_public_pem()))


def test_an_unreadable_public_key_is_refused() -> None:
    with pytest.raises(RuntimeError, match="readable"):
        assert_production_ready(settings(jwt_secret="", jwt_public_key="nope"))


def test_a_short_real_secret_is_still_refused_alongside_a_key() -> None:
    with pytest.raises(RuntimeError, match="32 characters"):
        assert_production_ready(settings(jwt_secret="short", jwt_public_key=_public_pem()))
