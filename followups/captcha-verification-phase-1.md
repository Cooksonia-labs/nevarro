# CAPTCHA verification — is the T2 estimate safe to build on?

**Status: Partially resolved 2026-09-01.** The page-inspection question is
answered and now reproducible from committed data. The **submission** question is
still open and can only be closed by POSTing.

## The question

`docs/ACCOUNT-ARCHITECTURE.md` plans a generic form extractor (T2) covering ~83
publications. That plan is discounted by "~27 rows carry a CAPTCHA script", a
figure the handover flagged as **the softest number in the measurement**. If most
of those 27 genuinely reject a POST without a solved token, they are T4 (a human)
and the T2 scope shrinks by ~11% of the catalog.

## What was actually wrong before this ran

The ~27 figure, and the tier counts (T1 80 / T2 83 / T3 34 / T4 48), came from a
fingerprinting pass **whose output was never committed**. Neither number was
reproducible from the repo: `capability-backfill-2026-08-31.json` carries only
feed fields (`feedState`, `feedUrl`, `feedItemCount`, `feedMedianReadSec`,
`feedFailureReason`, `catalogProvider`) — no CAPTCHA field, no tier, no platform
evidence. The tier table also predates #448, which deduplicated the catalog from
245 rows to 237, so its denominator no longer matches the catalog.

`services/search/scripts/fingerprint_signup.py` is that pass, written down, with
its output committed to `services/search/data/signup_fingerprint.json`.

## Method

One `GET` per `signup_url` across all 237 rows. Honest `NevarroBot/1.0` UA with a
contact URL, `robots.txt` fetched and honoured per host, one request per host
behind a lock. **Nothing was submitted.**

Eleven rows returned `429` on the first pass. Re-probed at 6s/host they all
returned `200` with a clean form — **those 429s were self-inflicted**, not
publisher policy, and the merged result records that. Worth remembering: a probe
that rate-limits itself reports the publisher as hostile.

## Result — the CAPTCHA population is 4.5x smaller than the planning figure

| verdict                   |   n | %     |
| ------------------------- | --: | ----- |
| `FORM_OK_NO_CAPTCHA`      | 140 | 59.1% |
| `NO_EMAIL_FORM`           |  48 | 20.3% |
| `FORM_OK_CAPTCHA_ON_PAGE` |  20 | 8.4%  |
| `HTTP_403`                |   7 | 3.0%  |
| `CAPTCHA_IN_FORM`         |   6 | 2.5%  |
| `SPA_NO_FORM`             |   6 | 2.5%  |
| `FETCH_FAILED`            |   6 | 2.5%  |
| `HTTP_404`                |   3 | 1.3%  |
| `ROBOTS_DISALLOWED`       |   1 | 0.4%  |

**28 publications carry a CAPTCHA script somewhere on the page** — the ~27 figure
reproduces. **Only 6 have one inside the signup form.** The other 22 are site-wide
bot scripts and contact-form widgets with nothing to do with newsletter signup —
the same 3.7x overcount `generic-form-handler-estimate.md` found from the other
direction, confirmed on the full catalog rather than a 78-row sample.

The 6 that are genuinely in-form, all rendering an interactive widget:

| publication             | kind      | mode             |
| ----------------------- | --------- | ---------------- |
| `css-weekly.com`        | turnstile | `widget_default` |
| `pointer.io`            | turnstile | `widget_default` |
| `iosdevweekly.com`      | turnstile | `widget_default` |
| `entrackr.com`          | recaptcha | `interactive_v2` |
| `uxdesignweekly.com`    | recaptcha | `interactive_v2` |
| `thekobeissiletter.com` | recaptcha | `interactive_v2` |

None is a score-only v3 integration, so all six are the blocking kind. Treat them
as T4 and route them to the operator queue.

## What this means for scope

**The T2 estimate was pessimistic, not optimistic.** CAPTCHA removes 6
publications (2.5%), not 27 (11%).

|                                   |            coverage |
| --------------------------------- | ------------------: |
| handlers today (Substack + Ghost) |      73/237 = 30.8% |
| handlers + generic form extractor | 166/237 = **70.0%** |

In the target quadrant — no handler **and** a thin-or-absent feed, 114 rows on the
current catalog (the handover's 125 was against the 245-row catalog) — **65 of 114
(57%) expose a postable form** and only 6 are CAPTCHA-blocked.

## The part that is still open, and must not be glossed

**Nothing was submitted, so nothing here proves a POST succeeds.** A GET cannot
observe honeypots, CSRF-to-session binding, or server-side validation. Every
`FORM_OK_*` verdict means "a form exists that we could POST", never "a POST is
accepted". `FORM_OK_CAPTCHA_ON_PAGE` (20 rows) additionally carries the risk that
a page-level script is wired to the signup submit by JS the parser cannot see.

Closing this needs one real POST per publication to a Nevarro probe address — the
probe-verification mechanism, so the work is not extra. Until then the 70% figure
is an **upper bound on reachability, not a delivery forecast**.

## Also found

`services/search/app/http_client.py` `post_form` sets no `User-Agent`, so every
live signup POST identifies as `Python-urllib/3.x`. That violates the
"identify honestly" rule and is the kind of thing a WAF blocks on sight. It must
carry the Nevarro UA before any live submission work begins.

## Reproducing

```bash
python3 services/search/scripts/fingerprint_signup.py            # all 237
python3 services/search/scripts/fingerprint_signup.py --only a.com,b.com --delay 6
cd services/search && pytest tests/test_fingerprint_signup.py
```

The classifier is the pure `classify(html)`; `probe()` only does network. That
split is load-bearing: the first draft of the test re-implemented the
classification, so rewriting the real classifier to the known-wrong page-scoped
version left all nine tests green. They now call `classify()` directly, and
neutralising form-scope detection, the email-input match, or the v2/v3 split each
turns the suite red.
