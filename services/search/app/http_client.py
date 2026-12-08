"""A tiny stdlib HTTP poster for provider signup.

Kept dependency-free and injectable so signup logic is unit-tested with a fake
and production uses this real implementation only when live signups are enabled.

This is the **rung-1** path: a one-shot POST to a known platform endpoint
(Substack's `/api/v1/free`, Ghost's magic-link route). There is no page to read
first and no session to carry, which is why it is a free function returning a
bare status.

Rung 2 — reading a real HTML form and posting it back with a session, an
`Origin`, and a realistic dwell — lives in `apps/api/src/services/signup/`,
next to Chromium (rung 3), the Prisma recipe cache, and the confirmation loop.
Do not grow a second implementation here.
"""

from __future__ import annotations

import json
import urllib.parse
import urllib.request

# Every request Nevarro makes to a publisher says who it is and where to read
# about it. `urllib` otherwise sends `Python-urllib/3.x`, which is both dishonest
# by omission and the single most WAF-blocked agent string on the internet — an
# unidentified POST to a signup form is indistinguishable from a spam bot.
#
# This is the *outbound signup* agent. The crawler and feed fetcher carry their
# own (`NevarroNewsletterCrawler/1.0`, `NevarroFeed/1.0`), which is a naming
# inconsistency worth resolving so a publisher allowlisting us has one name to
# allowlist — see followups/captcha-verification-phase-1.md.
USER_AGENT = "NevarroNewsletterSignup/1.0 (+https://nevarroapp.com/bot)"

# A request with no `Accept-Language` is one of the cheapest bot tells there is;
# every browser sends one. Costless to be honest about.
ACCEPT_LANGUAGE = "en-US,en;q=0.9"


def post_form(
    url: str,
    data: dict[str, str],
    timeout: float,
    *,
    as_json: bool = False,
    headers: dict[str, str] | None = None,
) -> int:
    if as_json:
        body = json.dumps(data).encode("utf-8")
        content_type = "application/json"
    else:
        body = urllib.parse.urlencode(data).encode("utf-8")
        content_type = "application/x-www-form-urlencoded"
    merged = {
        "Content-Type": content_type,
        "User-Agent": USER_AGENT,
        "Accept-Language": ACCEPT_LANGUAGE,
    }
    if headers:
        merged.update(headers)
    req = urllib.request.Request(
        url,
        data=body,
        method="POST",
        headers=merged,
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:  # noqa: S310 (https only by caller)
        return resp.status
