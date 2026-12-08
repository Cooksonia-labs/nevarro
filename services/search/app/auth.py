"""Session verification.

The web app calls this service directly, sending the same `flimsi_session` cookie
the Node API issues (see apps/api/src/utils/tokens.ts). We verify it here with
PyJWT so auth doesn't depend on the Node API.

Two algorithms, and only one of them should be left on (SECURITY-REVIEW F-8):

- **ES256** under ``JWT_PUBLIC_KEY``. The API signs with a private key this
  service never sees; the public half can verify a session and cannot mint one.
  This is the configuration to run.
- **HS256** under ``JWT_SECRET``, the original scheme. HMAC verification needs
  the signing secret, so a service holding it can forge a session for any user.
  Accepted only while this service is still given a real secret, for the
  rollout; leave ``JWT_SECRET`` unset here once ``JWT_PUBLIC_KEY`` is set.

The algorithm is read from the token header but only ever *chosen from* what is
configured — a header can select ES256 or HS256, never a key we did not intend
for it, which is what defeats the HS256-keyed-with-the-public-key forgery.
"""

from __future__ import annotations

from functools import lru_cache

import jwt
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.serialization import load_pem_public_key
from fastapi import Depends, HTTPException, Request, status

from .config import PLACEHOLDER_JWT_SECRET, Settings, get_settings


class Session:
    def __init__(self, user_id: str) -> None:
        self.user_id = user_id


@lru_cache(maxsize=4)
def load_session_public_key(pem: str) -> ec.EllipticCurvePublicKey:
    """Parse ``JWT_PUBLIC_KEY``. Env files often flatten a PEM to one line with
    literal ``\\n``; those are expanded. Anything but a P-256 key is refused."""
    text = pem.replace("\\n", "\n").strip() if "\\n" in pem else pem.strip()
    try:
        key = load_pem_public_key(text.encode())
    except ValueError as exc:
        raise ValueError("JWT_PUBLIC_KEY is not a readable PEM public key") from exc
    if not isinstance(key, ec.EllipticCurvePublicKey) or not isinstance(key.curve, ec.SECP256R1):
        raise ValueError("JWT_PUBLIC_KEY must be an EC P-256 public key")
    return key


def verify_session_token(
    token: str,
    secret: str | None,
    public_key: str | None = None,
) -> Session:
    """Verify a session JWT and return its Session. Raises jwt errors on
    invalid / expired / tampered tokens (caught by the dependency below).

    ``secret`` enables HS256 and ``public_key`` enables ES256; pass ``None`` (or
    an empty string) to refuse that algorithm outright."""
    alg = jwt.get_unverified_header(token).get("alg")
    if alg == "ES256" and public_key:
        payload = jwt.decode(token, load_session_public_key(public_key), algorithms=["ES256"])
    elif alg == "HS256" and secret:
        payload = jwt.decode(token, secret, algorithms=["HS256"])
    else:
        raise jwt.InvalidTokenError(f"session algorithm not accepted: {alg!r}")
    user_id = payload.get("userId")
    if not isinstance(user_id, str) or not user_id:
        raise jwt.InvalidTokenError("missing userId claim")
    return Session(user_id=user_id)


def hs256_secret(settings: Settings) -> str | None:
    """The secret HS256 may be verified with, or ``None`` when HS256 is off.

    Off when no secret is configured — the end state once ``JWT_PUBLIC_KEY`` is
    set — and, in production, when the secret is still the published
    placeholder. The production guard already refuses that configuration unless
    a public key is set; this is the second layer, so that a public-key deploy
    that simply never cleared the default cannot accept forged HS256 sessions.
    """
    secret = settings.jwt_secret.strip()
    if not secret:
        return None
    if settings.environment == "production" and secret == PLACEHOLDER_JWT_SECRET:
        return None
    return secret


def require_session(
    request: Request,
    settings: Settings = Depends(get_settings),
) -> Session:
    """FastAPI dependency: 401 unless the request carries a valid session cookie."""
    token = request.cookies.get(settings.session_cookie_name)
    if not token:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="No session")
    try:
        return verify_session_token(
            token, hs256_secret(settings), settings.jwt_public_key.strip() or None
        )
    except (jwt.PyJWTError, ValueError):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid session")
