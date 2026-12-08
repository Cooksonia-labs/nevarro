"""The Gemini implementation of `QueryInterpreter`.

Sibling of `interpret_anthropic.py`, and one of only two files in this service
that know a model vendor's wire format. Which one runs is `QUERY_AI_PROVIDER`,
mirroring how `AI_PROVIDER` works in `apps/api` — that repo keeps every vendor
behind one interface with a single directory allowed to name a vendor, and this
is the same idea at this service's smaller scale.

Three things are deliberate:

* **The key travels in a header, never the query string.** Gemini accepts
  `?key=`, which would put the credential into every URL that could then appear
  in an error, a redirect, or a proxy log. `x-goog-api-key` keeps it out of all
  of them.
* **`responseSchema`, verified against the live API before being trusted.** An
  unverified schema dialect would 400 *every* call and the feature would silently
  never work, so this was left out until there was a key to check it with. It was
  then checked, and it matters: without it the model returned `terms` and
  `categories` but omitted `meaning` and `confidence`, so the confidence gate in
  `sanitize()` rejected every answer and the lexicon never grew. `sanitize()`
  still validates the content — the schema constrains shape, not truth.
* **No retries.** A failed generation usually means unusable output; retrying
  costs money without changing the answer. Same reasoning as `gemini-provider.ts`.
"""

from __future__ import annotations

import json
import logging

from .interpret import Interpretation
from .interpret_http import post_json, scrub

logger = logging.getLogger("nevarro.search.interpret")

_ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"

# Generous relative to the ~60 tokens of JSON we want back, so a verbose answer is
# never truncated into invalid JSON.
MAX_OUTPUT_TOKENS = 1024

# Every field is required. Marking them optional is what produced the original
# bug: the model answered with only the fields the prompt happened to enumerate.
_RESPONSE_SCHEMA = {
    "type": "object",
    "properties": {
        "understood": {"type": "boolean"},
        "meaning": {"type": "string"},
        "terms": {"type": "array", "items": {"type": "string"}},
        "categories": {"type": "array", "items": {"type": "string"}},
        "confidence": {"type": "number"},
    },
    "required": ["understood", "meaning", "terms", "categories", "confidence"],
}


def _extract_text(body: dict) -> str:
    """The first text part of the first candidate, or "".

    Defensive by design: a safety block, a recitation stop, or an empty candidate
    list all produce a well-formed response with no text, and none of those are
    worth distinguishing here — the caller records a negative entry either way.
    """
    for candidate in body.get("candidates") or []:
        for part in (candidate.get("content") or {}).get("parts") or []:
            text = part.get("text")
            if text:
                return text
    return ""


class GeminiInterpreter:
    """Asks Gemini what a query means. Never raises."""

    def __init__(self, *, api_key: str, model: str, system: str, timeout: float) -> None:
        self._api_key = api_key
        self._model = model
        self._system = system
        self._timeout = timeout

    def interpret(self, query: str) -> Interpretation | None:
        try:
            body = post_json(
                _ENDPOINT.format(model=self._model),
                {
                    "systemInstruction": {"parts": [{"text": self._system}]},
                    "contents": [{"role": "user", "parts": [{"text": query}]}],
                    "generationConfig": {
                        "responseMimeType": "application/json",
                        "responseSchema": _RESPONSE_SCHEMA,
                        "maxOutputTokens": MAX_OUTPUT_TOKENS,
                    },
                },
                {"x-goog-api-key": self._api_key},
                self._timeout,
            )
            text = _extract_text(body)
            if not text:
                return None
            payload = json.loads(text)
            if not isinstance(payload, dict):
                return None
            return Interpretation(
                understood=bool(payload.get("understood")),
                meaning=str(payload.get("meaning") or ""),
                terms=tuple(str(t) for t in (payload.get("terms") or [])),
                categories=tuple(str(c) for c in (payload.get("categories") or [])),
                confidence=float(payload.get("confidence") or 0.0),
            )
        except Exception as exc:
            # Every failure mode lands here on purpose — auth, quota, timeout,
            # connection, malformed JSON, and an unexpected response shape. The
            # caller is a background task that only ever adds vocabulary, so
            # there is no failure here worth surfacing to a searcher.
            logger.warning(
                "gemini query interpretation failed for %r: %s",
                query,
                scrub(f"{type(exc).__name__}: {exc}", self._api_key),
            )
            return None
