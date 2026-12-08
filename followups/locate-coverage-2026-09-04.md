# Locate coverage, measured where the solver runs

> **Status: Measured 2026-09-04.** The first corpus figure for the signup solver
> taken from clean egress. Supersedes every earlier number, all of which came
> from a sandbox Cloudflare has flagged.

## The number

**172 of 237 publications (72.6%)** — the solver reaches the signup page and
identifies the email field it would fill.

| Outcome             |   n | share |
| ------------------- | --: | ----: |
| `LOCATED`           | 172 | 72.6% |
| `NO_EMAIL_FIELD`    |  25 | 10.5% |
| `CHALLENGE_ON_LOAD` |  18 |  7.6% |
| `NO_FIELDS_AT_ALL`  |  16 |  6.8% |
| `NAV_FAILED`        |   6 |  2.5% |

**This is the first of three bands and they are never merged.** Locating a field
is not submitting one, and submitting is not a delivered edition. Nothing was
submitted by this run: no typing, no clicks, no posts, nobody subscribed to
anything.

Confidence in the located band is high rather than marginal: every one of the
172 scored **>= 100**, meaning a real `type="email"` input was present, with a
median of 245. There are no weak guesses in that number.

## Two corrections to earlier claims

**The CAPTCHA floor was understated, not overstated.** `solver-known-gaps.md`
recorded 5 `CHALLENGE_ON_LOAD` rows and called them "an honest floor";
`measure-where-it-runs-egress.md` then argued that figure was invalid because it
came from a flagged egress. Both were right about the method and wrong about the
direction — from clean egress it is **18**. These are genuine publisher
defences, and per the standing rule they are classified by failing a real
attempt, never by detecting a script tag.

**Three failures in the first pass were mine — not six.** At concurrency 4, six
rows answered 429. Re-run serially, **three** locate cleanly (`finimize.com`,
`techinasia.com`, `thecontinent.org`); the three `tldr.tech` entries answered
**429 again at concurrency 1**. That is a persistent throttle against our egress,
not a burst artifact, and attributing it to my own concurrency was wrong. Those
three belong with the egress work. The committed script still defaults to
concurrency 1, and anything answering 429 must be re-run serially before it
counts as a failure.

### The `NO_EMAIL_FIELD` bucket measured the wrong thing entirely

**`scripts/locate-corpus.ts` never attempts progressive disclosure.** It
hand-composes `waitForFieldsToSettle` -> `observeAllFramesDetailed` ->
`chooseEmailField` and stops. The shipped solver does more: `solveOnPage` runs
observe -> choose -> **disclose** -> re-observe -> re-choose, and it already
accepts a `locateOnly` flag that returns before typing anything.

So every `NO_EMAIL_FIELD` below is a **pre-disclosure verdict**, and 72.6% is a
floor on a composition that is not the product. Re-run through
`solveSignupForm({ locateOnly: true })` — the same path a real subscribe takes —
the machinery works: `thebrowser.com` clicked _"Become a subscriber"_, the field
appeared, and the row located. It had been counted as a failure.

That makes three ceilings in this project that dissolved on inspection: Morning
Brew's "structurally unreachable" Cloudflare gate (my own flagged egress), the
"5 CAPTCHA rows are an honest floor" (18 once measured properly), and now this
one. The pattern is the same every time — **the measurement was of the wrong
thing, and the wrong thing was always the thing I had built myself.**

## Where the remaining 65 actually go

Not one bucket. They need different work, and a single percentage hides that.

### Publisher defence — 18 (7.6%)

403 on load, from clean egress. Real. Not solvable without defeating a CAPTCHA,
which is out of bounds by standing rule.

- `bloomberg.com` — status=403
- `axios.com` — status=403
- `marginalrevolution.com` — status=403
- `moneycontrol.com` — status=403
- `momentum.asia` — status=403
- `moneysavingexpert.com` — status=403
- `sifted.eu` — status=403
- `thedefiant.io` — status=403
- `join1440.com` — status=403
- `thepourover.org` — status=403
- `producthunt.com` — status=403
- `tokyodev.com` — status=403
- `businessoffashion.com` — status=403
- `cbinsights.com` — status=403
- `levelup.gitconnected.com` — status=403
- `stackedmarketer.com` — status=403
- `creatorscience.com` — status=403
- `punchbowl.news` — status=403

### A real solver gap — 25 (10.5%)

The page loaded and fields were observed; none scored as an email input. Several
carry a great many fields — `theresanaiforthat.com` 94, `parentdata.org` 62,
`capitalbrief.com` 32 — which is the signature of an email input behind a
disclosure trigger rather than one that is absent. **This is the largest
addressable bucket and the obvious next piece of work.**

- `stratechery.com` **(paid)** — 3 fields, none scored as email
- `thebrowser.com` — 1 fields, none scored as email
- `medianama.com` — 1 fields, none scored as email
- `politico.eu` — 1 fields, none scored as email
- `betakit.com` — 1 fields, none scored as email
- `capitalbrief.com` — 32 fields, none scored as email
- `wamda.com` — 11 fields, none scored as email
- `marketingexamples.com` — 2 fields, none scored as email
- `koreatechtoday.com` — 3 fields, none scored as email
- `futurestartup.com` — 3 fields, none scored as email
- `dailymaverick.co.za` — 1 fields, none scored as email
- `nordic9.com` — 4 fields, none scored as email
- `finanz-szene.de` — 7 fields, none scored as email
- `theankler.com` — 7 fields, none scored as email
- `parentdata.org` — 62 fields, none scored as email
- `eye-on.ai` — 2 fields, none scored as email
- `semianalysis.com` **(paid)** — 17 fields, none scored as email
- `theresanaiforthat.com` — 94 fields, none scored as email
- `towardsdatascience.com` — 4 fields, none scored as email
- `androidweekly.net` — 5 fields, none scored as email
- `changelog.com` — 6 fields, none scored as email
- `thekobeissiletter.com` — 7 fields, none scored as email
- `workweek.com` — 1 fields, none scored as email
- `tedium.co` — 7 fields, none scored as email
- `spec.fm` — 1 fields, none scored as email

### Page loaded, no inputs at all — 16 (6.8%)

Mostly 200s with a genuinely empty form surface: the signup lives somewhere
other than the catalogued URL. Catalog accuracy, not solver capability.

- `tldr.tech` — page had no inputs
- `finshots.in` — page had no inputs
- `tldr.tech/ai` — page had no inputs
- `theathletic.com` — page had no inputs
- `interconnected.blog` — page had no inputs
- `vietcetera.com` — page had no inputs
- `condia.com` — page had no inputs
- `startupeable.com` — page had no inputs
- `orbitalindex.com` — page had no inputs
- `waterandmusic.com` — page had no inputs
- `going.com` — page had no inputs
- `thegradient.pub` — page had no inputs
- `ai-supremacy.com` — page had no inputs
- `quastor.org` — page had no inputs
- `dbweekly.com` — page had no inputs
- `tldr.tech/webdev` — page had no inputs

### Catalog rot — 5 of the 6 `NAV_FAILED`

`ERR_NAME_NOT_RESOLVED` or an SSL failure: the domain no longer resolves. Not a
solver gap at all, and it should be swept out of the catalog.

- `inc42.com` — page.goto: Download is starting
- `cogitospace.com` — page.goto: net::ERR_NAME_NOT_RESOLVED at https://thesignal.cogitospace
- `chartr.co` — page.goto: net::ERR_SSL_PROTOCOL_ERROR at https://www.chartr.co/
- `sumapositiva.com` — page.goto: net::ERR_NAME_NOT_RESOLVED at https://sumapositiva.com/
- `afterschool.dev` — page.goto: net::ERR_NAME_NOT_RESOLVED at https://www.afterschool.dev/
- `deeplearningweekly.com` — page.goto: net::ERR_NAME_NOT_RESOLVED at https://deeplearningweekly.co

## How to reproduce

```bash
railway ssh --service worker
cd /app/apps/api && ./node_modules/.bin/tsx scripts/locate-corpus.ts
```

The script refuses to run from an egress that cannot reach two known-good
control URLs cleanly, and exits 2. That guard is the entire lesson of
`measure-where-it-runs-egress.md` made mechanical: measured the same day, this
sandbox returns **403** for `morningbrew.com/subscribe` and the worker returns
**200**.

## What this does not tell you

- **Nothing about submission.** A located field may still be refused on submit —
  MC4WP silently rejects sub-second submissions inside a `200`, and Morning Brew
  rejects a plus-addressed signup inside a `202`. See `a-2xx-is-not-an-oracle.md`.
- **Nothing about delivery.** Only a genuinely delivered edition proves the
  chain, and that oracle has still not fired.
- **Nothing about paid publications.** 9 in the catalog are paid; a paywall is a
  real refusal, not a gap to close.
