"""The Anthropic implementation of `QueryInterpreter`.

Sibling of `interpret_gemini.py`. Not the configured default — this deployment
runs `AI_PROVIDER=gemini` everywhere — but `QUERY_AI_PROVIDER` advertises the
option, so the option has to actually exist rather than being a config value that
fails at boot.

Two API details are load-bearing and were checked against the current API rather
than recalled, because both changed recently:

* **No sampling parameters.** `temperature`, `top_p` and `top_k` are rejected on
  this model family with a 400. There is no knob to turn; steer with the prompt.
* **Thinking is on by default and shares the `max_tokens` budget.** A `max_tokens`
  sized to the ~60 tokens of JSON we want would be consumed by thinking before
  the answer began, so the cap is generous and `effort` is `low` instead.

`stop_reason: "refusal"` arrives as a normal 200 with empty content, so it is
checked before the content is read.
"""

from __future__ import annotations

import json
import logging

from .interpret import Interpretation
from .interpret_http import post_json, scrub

logger = logging.getLogger("nevarro.search.interpret")

_ENDPOINT = "https://api.anthropic.com/v1/messages"
_API_VERSION = "2023-06-01"

# Thinking shares this budget with the answer, so it is sized for the thinking,
# not for the JSON.
MAX_OUTPUT_TOKENS = 2048


def _extract_text(body: dict) -> str:
    for block in body.get("content") or []:
        if block.get("type") == "text" and block.get("text"):
            return block["text"]
    return ""


class AnthropicInterpreter:
    """Asks Claude what a query means. Never raises."""

    def __init__(self, *, api_key: str, model: str, system: str, timeout: float) -> None:
        self._api_key = api_key
        self._model = model
        # The model is asked for a bare JSON object rather than being given a
        # response schema: this path has no live endpoint to verify a schema
        # dialect against, and `sanitize()` validates the content either way.
        self._system = system + "\n\nRespond with a single JSON object and nothing else."
        self._timeout = timeout

    def interpret(self, query: str) -> Interpretation | None:
        try:
            body = post_json(
                _ENDPOINT,
                {
                    "model": self._model,
                    "max_tokens": MAX_OUTPUT_TOKENS,
                    "output_config": {"effort": "low"},
                    "system": self._system,
                    "messages": [{"role": "user", "content": query}],
                },
                {"x-api-key": self._api_key, "anthropic-version": _API_VERSION},
                self._timeout,
            )
            if body.get("stop_reason") == "refusal":
                logger.warning("anthropic query interpretation refused for %r", query)
                return None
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
            logger.warning(
                "anthropic query interpretation failed for %r: %s",
                query,
                scrub(f"{type(exc).__name__}: {exc}", self._api_key),
            )
            return None
