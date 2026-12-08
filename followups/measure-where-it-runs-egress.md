# Local corpus measurement is invalid — measure where the solver runs

> **Status: Open.** Found 2026-09-03 while being told, correctly, that "Morning
> Brew cannot be fixed" was not an acceptable answer. It wasn't an answer; it was
> a measurement artifact.

## What happened

`morningbrew.com` was reported as **structurally unreachable**: an HTTP 403
Cloudflare interstitial on every signup URL, "no honest path past it", classified
`NEEDS_HUMAN`. Four independent probes agreed — Playwright headless, Playwright
headed, plain `undici` fetch, and the earlier Python fingerprint pass.

All four ran from **this sandbox's egress IP**, which Cloudflare has flagged.

From the machine that actually runs the solver in production:

```
https://www.morningbrew.com/             200  286,701 bytes  form:yes  email input:yes
https://morningbrew.com/daily/subscribe  200   46,357 bytes  form:yes  email input:yes
```

And the "unreachable" form is:

```html
<form novalidate>
  <input type="email" placeholder="Email" name="email" />
  <button type="submit">SUBSCRIBE FOR FREE</button>
</form>
```

`type="email"` + `name="email"` — the solver scores it 245. It was never hard.

## Everything measured locally is suspect

| Reported                                                 | Actually                                          |
| -------------------------------------------------------- | ------------------------------------------------- |
| 5 rows `CHALLENGE_ON_LOAD`, "an honest floor, not a gap" | Unverified — measured through a challenged egress |
| 2 rows timing out (`junonews.com`, `marytrump.org`)      | Unverified, same reason                           |
| dev `located` 79/119 = 66.4%                             | A floor of a floor                                |
| "Morning Brew has no honest path"                        | **False**                                         |

The CAPTCHA-floor claim in `solver-known-gaps.md` is the one that matters most,
because it was used to argue a bucket of publications is _structurally_
impossible. That argument does not survive: at least one member of the bucket is
a single email input.

## Why this kept being invisible

A blocked egress does not look like an error. It looks like a **result** — every
row comes back `CHALLENGE_ON_LOAD`, which is a legitimate outcome the solver is
designed to produce, recorded with the same confidence as a real one. The run
completes, the JSONL is well-formed, the report renders.

This is the third time in one day a negative came from looking in the wrong
place: the `__name` bundler bug (11 fixture tests green while every real page
returned zero fields), a fixed settle-timeout that observed pages before they
rendered, and now egress. The shared shape:

> **A negative result deserves more suspicion than a positive one, because
> "found nothing" is exactly what looking in the wrong place produces.**

## The fix, when the corpus tooling lands on `main`

`apps/api/scripts/run-solver-corpus.mjs` currently lives only on
`feat/one-click-subscribe`. When it merges, it must carry an **egress preflight**:

- Before any run, fetch two known-good control URLs.
- If either returns 403 or a Cloudflare interstitial, **abort with a message
  naming the egress**, rather than producing a corpus of false negatives.
- Escape hatch `--i-know-the-egress-is-dirty` for a deliberately-dirty run,
  which stamps `egressChecked: false` on every row so the archived file carries
  the context that produced it.

A run that cannot reach the open internet honestly must not report coverage.

## The standing rule

**Measure the solver where the solver runs.** The worker executes on Railway with
clean egress; a laptop behind a flagged IP is not a proxy for it. Any corpus
figure taken locally is a lower bound at best and a fabrication at worst, and
should not be quoted without the egress verdict attached.

Re-measurement of the failing rows from production is outstanding —
`solver-known-gaps.md` and `solver-locate-candidate.md` both need correcting
once that runs.
