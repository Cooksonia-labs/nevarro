"""One JSON POST, over the standard library.

Query interpretation needs a single request/response per unknown query. Reaching
for a vendor SDK to do that cost more than it looked: `google-genai` requires
`pydantic>=2.12.5` against this service's pinned `2.10.4`, which is a
`ResolutionImpossible` — pip cannot install the requirements file at all, so the
Python test job and the Docker build both fail before running anything. The
`anthropic` SDK drags a second HTTP stack (`httpx2`) in as well.

Bumping a FastAPI service's core validation library for an optional background
feature is the wrong trade, so the transport is `urllib` instead. `http_client.py`
sets the same precedent for outbound signup POSTs, and its "do not grow a second
implementation here" note is about signup logic, not about the choice of client.

This module is vendor-neutral on purpose: only `interpret_<vendor>.py` knows a
wire format, and HTTP is not vendor knowledge.
"""

from __future__ import annotations

import json
import urllib.error
import urllib.request


class HttpError(RuntimeError):
    """A non-2xx response, carrying the status and a short body excerpt.

    The excerpt is capped because a provider error body can be large, and it is
    the caller's job to scrub it before it reaches a log.
    """

    def __init__(self, status: int, body: str) -> None:
        super().__init__(f"HTTP {status}: {body[:300]}")
        self.status = status
        self.body = body


def post_json(
    url: str, payload: dict, headers: dict[str, str], timeout: float
) -> dict:
    """POST `payload` as JSON and return the decoded response.

    Raises on transport failure, a non-2xx status, or a body that is not JSON.
    Every caller here treats any exception as "no answer", so there is nothing to
    gain from returning error sentinels.
    """
    body = json.dumps(payload).encode("utf-8")
    request = urllib.request.Request(url, data=body, method="POST")
    request.add_header("content-type", "application/json")
    for key, value in headers.items():
        request.add_header(key, value)

    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            return json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:  # 4xx/5xx carry a readable body
        raise HttpError(exc.code, exc.read().decode("utf-8", "replace")) from exc


def scrub(text: str, *secrets: str) -> str:
    """Remove credentials from a string bound for the log.

    Both providers send the key in a header rather than the query string, so a
    key should never appear in an error to begin with — this is the belt to that
    braces. `gemini-provider.ts` documents the same reasoning: an SDK or server
    error can echo the request, and a request is one plausible place for a key to
    appear.
    """
    for secret in secrets:
        if secret and secret in text:
            text = text.replace(secret, "***")
    return text
