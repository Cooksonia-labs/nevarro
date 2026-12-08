# PostHog records nothing — confirmed symptom, unconfirmed cause

> **Status: Open — diagnosed, not fixed.** The symptom is measured and certain.
> The root cause is not, and this file ships **no code change** on purpose: the
> fix would edit a CSP-hash-pinned inline script in `apps/web/index.html`, where a
> wrong byte silently disables the script in production, and production deploys
> are currently frozen behind dead CI so the change could not be verified.
>
> Read "The decisive probe" before touching anything.

## The symptom

Verified against live production, with event requests aborted at the network
layer so nothing was polluted (one deliberate unblocked load excepted).

| probe                                                                                                                    | result                                                         |
| ------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------- |
| Snippet present on pre-rendered pages (`/`, `/newsletter/stratechery`, `/best/ai-newsletters`, `/newsletters?q=climate`) | **yes** — `array.js` requested, **0 CSP violations**           |
| Library loads                                                                                                            | **yes** — `__loaded: true`; `config.js` + `surveys.js` fetched |
| Event POSTs, **unblocked** load of `/`, 8 s                                                                              | **0**                                                          |
| Event POSTs on SPA routes (`/waitlist`, `/pricing`)                                                                      | **0**                                                          |
| After a **manual `posthog.capture()`**                                                                                   | **0**                                                          |
| `posthog.debug(true)` then `capture()`                                                                                   | logs `set_config`, then **no capture line at all**             |
| Flush on `visibilitychange → hidden` / `pagehide`                                                                        | **0** / **0**                                                  |
| `history.pushState` — the exact trigger `capture_pageview:'history_change'` keys on                                      | **0**                                                          |
| Full navigation away                                                                                                     | **0**                                                          |
| Any `/decide` or `/flags` call                                                                                           | **0**                                                          |

Live runtime config at the time: `api_host: us.i.posthog.com`, `autocapture: true`,
`opt_out: false`, `is_capturing(): true`, `capture_pageview: "history_change"`,
`defaults: "2026-05-30"`, `get_explicit_consent_status(): "pending"`.

## Ruled out

- **CSP.** Zero violations, and every PostHog asset loads. Not the blocker.
- **Pre-rendering.** The snippet is present and executing on pre-rendered pages,
  SPA routes, and query-string routes alike.
- **Consent.** This was the leading suspect and it is **wrong**. Checked against
  `posthog-js` source: both consent gates — `cookieless_mode: 'on_reject'` with
  `PENDING`, and `opt_out_capturing_by_default: true` with `PENDING` — work by
  making `isOptedOut()` return true, which makes **`is_capturing()` return
  false**. We measured `is_capturing(): true`. A `pending` consent status with
  capturing enabled is the normal state for a site that never asks for consent,
  not a fault. Do not spend time here.
- **"It must be working really."** A sub-agent concluded _"PostHog does load and
  fire"_ from the snippet being present in all 651 built files, the CSP hashes
  matching, and a followup recording `__loaded: true`. All three establish that
  the library **loads**. None observes an event leaving the browser. That is the
  loads-versus-fires distinction; the network trace wins.

## What the evidence actually points at

**Zero `/flags` calls is the loudest signal.** A fully initialized `posthog-js`
requests `/flags` on init unless `advanced_disable_flags` is set, and it is not
set in our config. Combined with `capture()` producing **no debug line at all** —
not "capture suppressed", not "opted out", nothing — the shape of this is _the
snippet's stub queue was never drained by the real library_, rather than _the real
library decided not to send_. A suppressed capture logs; a capture that is still
the stub's `push()` into `_i` cannot log, because that function contains no
logging.

That sits awkwardly against `__loaded: true`, which says the real library did
initialize. Resolving that contradiction is the whole remaining task, and it is
not resolvable from documentation — it needs a live page.

Worth noting: the snippet's guard has been **modified** from the stock PostHog
loader. Stock is `e.__SV||(...)`; ours is
`e.__SV||(window.posthog && window.posthog.__loaded)||(...)`. That extra clause is
a plausible place for the stub/real handoff to go wrong and is the first thing to
examine.

## The decisive probe

One line, on a live page, distinguishes the two hypotheses:

```js
posthog.capture.toString();
```

- If it contains `push([e].concat(...))` — it is **still the snippet stub**. The
  real library never replaced the queue, and every `capture()` since launch has
  gone into an array in memory. Fix the loader/guard.
- If it is the real implementation — the library is wired and something inside is
  dropping the send. Then check `posthog.config.advanced_disable_flags`,
  `posthog._requestQueue`, and whether `api_host` resolves.

Also worth capturing in the same session: `posthog.__loaded`, `posthog._i`,
`window.posthog === posthog`, and whether `defaults: '2026-05-30'` is a preset the
served `array.js` build recognises — it is dated after several documented presets
and nothing confirms it is valid.

This could not be run for this writeup: the browser extension was not connected.

## Before re-enabling it, fix the payload too

**Autocapture sends `$el_text`** — which on the inbox is newsletter subject lines.
A known, accepted, unfixed item (F-13). It is moot only because nothing fires; it
becomes live the moment this is fixed, so the two must land together.

Related: **`?q=` search terms are not redacted.** `sanitize_properties` only
rewrites `/(s|stack|shares)/<segment>` path segments, and `DirectorySearchBox`
navigates per debounced keystroke burst — so once capture works, partial search
queries land in `$current_url`. That needs a decision before the first event is
recorded, not after.

## Also true, and not PostHog's fault

The only non-2xx on the homepage is `401 GET /auth/me`, the correct signed-out
response. It is **not** an analytics failure and must not be misattributed to one
later.

## Why this is not urgent for measurement

Signup attribution deliberately does not depend on PostHog — it is server-side, in
`signup_attribution` (see [`signup-attribution-coverage.md`](signup-attribution-coverage.md)).
Search Console answers "what did they search"; the database answers "did they sign
up". PostHog is a gap in behavioural analytics, not in the acquisition
measurement the weekly report is built on.

The privacy policy also **does not disclose PostHog** (`Privacy.tsx` lists
Postmark, R2, Fly.io, Plaid — and says hosting is Fly.io while the Caddyfile says
Railway). That is a compliance gap found while auditing analytics, and it should
be resolved before analytics starts recording, not after.
