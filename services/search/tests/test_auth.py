import time

import jwt
import pytest

from app.auth import verify_session_token

SECRET = "test-secret-at-least-32-characters-long!!"


def _token(claims: dict, secret: str = SECRET) -> str:
    return jwt.encode(claims, secret, algorithm="HS256")


def test_valid_session_returns_user_id():
    token = _token({"userId": "user-123", "iat": int(time.time())})
    session = verify_session_token(token, SECRET)
    assert session.user_id == "user-123"


def test_expired_token_rejected():
    token = _token({"userId": "u", "exp": int(time.time()) - 10})
    with pytest.raises(jwt.PyJWTError):
        verify_session_token(token, SECRET)


def test_wrong_secret_rejected():
    token = _token({"userId": "u"}, secret="a-different-secret-value-of-length!!")
    with pytest.raises(jwt.PyJWTError):
        verify_session_token(token, SECRET)


def test_missing_user_id_rejected():
    token = _token({"sub": "no-userid-claim"})
    with pytest.raises(jwt.InvalidTokenError):
        verify_session_token(token, SECRET)


# ── F-8: ES256 under a public key ──────────────────────────────────────────
from cryptography.hazmat.primitives import serialization  # noqa: E402
from cryptography.hazmat.primitives.asymmetric import ec  # noqa: E402

from app.auth import hs256_secret, load_session_public_key  # noqa: E402
from app.config import PLACEHOLDER_JWT_SECRET, Settings  # noqa: E402


def _pair():
    private = ec.generate_private_key(ec.SECP256R1())
    public_pem = (
        private.public_key()
        .public_bytes(serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo)
        .decode()
    )
    return private, public_pem


PRIVATE, PUBLIC = _pair()


def _es256(claims: dict, key=PRIVATE) -> str:
    return jwt.encode(claims, key, algorithm="ES256")


def test_es256_session_verifies_with_the_public_key_alone():
    token = _es256({"userId": "user-123", "iat": int(time.time())})
    assert verify_session_token(token, None, PUBLIC).user_id == "user-123"


def test_es256_signed_by_another_key_is_rejected():
    other, _ = _pair()
    with pytest.raises(jwt.PyJWTError):
        verify_session_token(_es256({"userId": "victim"}, key=other), None, PUBLIC)


def test_hs256_is_refused_when_no_secret_is_configured():
    with pytest.raises(jwt.InvalidTokenError, match="not accepted"):
        verify_session_token(_token({"userId": "u"}), None, PUBLIC)


def test_es256_is_refused_without_a_public_key():
    with pytest.raises(jwt.InvalidTokenError, match="not accepted"):
        verify_session_token(_es256({"userId": "u"}), SECRET, None)


def test_algorithm_confusion_forgery_is_rejected():
    # HS256 "signed" with the published public key as the HMAC secret.
    header = {"alg": "HS256", "typ": "JWT"}
    import base64
    import hashlib
    import hmac
    import json

    def b64(raw: bytes) -> str:
        return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()

    signing_input = f"{b64(json.dumps(header).encode())}.{b64(json.dumps({'userId': 'victim'}).encode())}"
    sig = hmac.new(PUBLIC.encode(), signing_input.encode(), hashlib.sha256).digest()
    token = f"{signing_input}.{b64(sig)}"
    with pytest.raises(jwt.PyJWTError):
        verify_session_token(token, None, PUBLIC)


def test_unsigned_token_is_rejected():
    token = jwt.encode({"userId": "victim"}, key=None, algorithm="none")
    with pytest.raises(jwt.InvalidTokenError):
        verify_session_token(token, SECRET, PUBLIC)


def test_public_key_accepts_a_one_line_escaped_pem():
    assert load_session_public_key(PUBLIC.strip().replace("\n", "\\n")).curve.name == "secp256r1"


def test_public_key_must_be_p256():
    p384 = (
        ec.generate_private_key(ec.SECP384R1())
        .public_key()
        .public_bytes(serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo)
        .decode()
    )
    with pytest.raises(ValueError, match="P-256"):
        load_session_public_key(p384)
    with pytest.raises(ValueError, match="readable"):
        load_session_public_key("not a key")


def test_hs256_secret_is_off_when_empty_and_for_the_placeholder_in_production():
    assert hs256_secret(Settings(jwt_secret="")) is None
    assert hs256_secret(Settings(environment="production", jwt_secret=PLACEHOLDER_JWT_SECRET)) is None
    # Development keeps working on the placeholder, as before.
    assert hs256_secret(Settings(environment="development", jwt_secret=PLACEHOLDER_JWT_SECRET))
    assert hs256_secret(Settings(jwt_secret=SECRET)) == SECRET
