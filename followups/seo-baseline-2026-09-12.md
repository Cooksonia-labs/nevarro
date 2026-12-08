# SEO measurement baseline — 2026-09-12

> **Status: Reference** — measurements taken 2026-09-12, against production as
> deployed and `origin/main` at `e89bcb98`. Recorded so that "it went up" can
> later be a fact rather than a feeling. Nothing here is an estimate: every
> number states where it came from, and every number that does not exist is
> marked as not existing rather than filled in.

This is the **before** picture. It is taken deliberately early — before the
directory grows — because a baseline is the one thing that cannot be captured
retroactively.

---

## Read the caveat before the numbers

**1. There is no Google Search Console property, so the headline SEO numbers do
not exist.** Not "are low" — do not exist. Checked three ways: no
`google-site-verification` meta on `origin/main`, none in the served production
HTML, and no GSC/Bing API integration, credential or script anywhere in the
repo. Indexed page count, impressions, clicks, queries and positions are
therefore **unavailable**, and no proxy has been substituted for them.

That is itself the finding. The first month after the property is verified
becomes the real baseline for those five fields.

**2. The performance numbers were taken from a sandbox whose egress IP
Cloudflare has flagged.** `followups/measure-where-it-runs-egress.md` records
that every corpus figure previously taken from this machine was invalidated for
exactly that reason, and the apex is Cloudflare-proxied. The LCP/CLS figures
below are lab measurements from a suspect vantage point — directionally useful,
**not** authoritative, and not a substitute for field data.

**3. Production is frozen.** Every GitHub Actions run completes as
`startup_failure` in 0 s, so Railway has nothing to gate a deploy on. The
deployed bundle is `index-CHX3ulo4.js` and has not changed in days. Where the
deployed state and `origin/main` differ, both are recorded — a baseline that
described only `main` would describe a site nobody can visit.

**4. "Where signups came from" is not merely unknown, it is unrecorded.** There
is no attribution column on `User`. See the section below; closing that is the
M2 work this baseline exists to precede.

---

## Search Console / Bing — no baseline available

| Field                                       | Value                  | Source                                                 |
| ------------------------------------------- | ---------------------- | ------------------------------------------------------ |
| Indexed page count                          | **No property exists** | no verification tag on `origin/main` or in served HTML |
| Impressions, last 28 d                      | **No property exists** | —                                                      |
| Clicks, last 28 d                           | **No property exists** | —                                                      |
| Queries the site appears for, with position | **No property exists** | —                                                      |
| Bing Webmaster Tools                        | **No property exists** | no `msvalidate.01`, no `BingSiteAuth.xml`              |

**Blocked on the owner.** Verification needs a token generated from the Search
Console and Bing dashboards; it cannot be produced from the repo. Once supplied,
the tag goes in `apps/web/index.html` — note that file's inline scripts are
CSP-hash-pinned in `apps/web/Caddyfile`, so a `<meta>` addition is safe but a
script-based verification method is not.

## What we can count ourselves — our numbers, not Google's

These describe what the site _offers_ for indexing. **They are not an index
count** and must never be reported as one.

| Field                                  | Deployed (production) | `origin/main` | Pending in open PRs |
| -------------------------------------- | --------------------- | ------------- | ------------------- |
| Publications in the catalogue          | 575                   | 575           | 575                 |
| Hand-written editorial entries         | 56                    | 56            | 71 (#598)           |
| Indexable publication pages            | 56                    | 56            | 71 (#598)           |
| Sitemap URLs                           | **116**               | 116           | 136 (#598)          |
| Listable categories that are indexable | 11                    | 11            | 15 (#598)           |

Deployed sitemap composition, from `curl https://nevarroapp.com/sitemap.xml`:

```
 56  /newsletter/*      individual publications
 43  /newsletters/*     directory index pages + category pages
  5  /best/*            curated collections
  4  /compare/*         competitor comparisons
  8  marketing          /  /pricing  /privacy  /terms  /quiz  /login  /signup  /newsletters
────
116  total, every one carrying a <lastmod>
```

Corroboration that 56 is right rather than asserted: the loaded `@nevarro/catalog`
module reports 56 `EDITORIAL` keys and 56 indexable publications, and the live
sitemap independently contains exactly 56 `/newsletter/*` URLs.

The deployed homepage still serves `<title>Nevarro — A focused inbox for paid
newsletters</title>`; the repositioning PRs are open and unmerged.

## Core Web Vitals

Lab, cold, one run each, Chromium at 1280×900, from this machine. **Read caveat 2.**

| Route                     | LCP    | FCP    | CLS   | TTFB   |
| ------------------------- | ------ | ------ | ----- | ------ |
| `/`                       | 864 ms | 724 ms | **0** | 327 ms |
| `/newsletters`            | 472 ms | 472 ms | **0** | 253 ms |
| `/newsletter/stratechery` | 628 ms | 548 ms | **0** | 245 ms |
| `/best/ai-newsletters`    | 340 ms | 340 ms | **0** | 231 ms |

**INP: not measurable, and not estimated.** INP requires real user interaction
or CrUX field data. There is no `web-vitals` package, no `PerformanceObserver`
anywhere in `apps/` or `packages/`, and `apps/web/lighthouserc.cjs` runs
`onlyCategories: ['accessibility']` — so the repo measures no performance metric
of any kind today.

## Signups — real production figures

Read from the production database on 2026-09-12 via
`railway ssh --service api`, read-only counts:

| Field                                       | Value      |
| ------------------------------------------- | ---------- |
| Total user accounts                         | **3**      |
| Waitlist entries                            | **0**      |
| Accounts with a referrer (`referredBy` set) | **0**      |
| Accounts using Google/Apple sign-in         | 1          |
| First signup                                | 2026-08-19 |
| Most recent signup                          | 2026-09-05 |

Small numbers are still the baseline. Three is a fact; "a few" is not.

**Where those signups came from cannot be answered, and will not be until M2
lands.** `User` has no `utm_*`, `referrer`, `landingPage` or `source` column —
the only provenance is `referredBy`, and a null there means _not referred by
another user_, which is **not** the same as "organic". Reporting it as organic
would merge organic with direct, which the standing rule forbids.

The mechanism is closer than it looks and still completely broken:
`captureUtm()` stores UTM params in `sessionStorage`, `Signup.tsx:175` puts them
on the request as `metadata`, the client serialises them — and
`SignupBody.parse()` at `apps/api/src/routes/auth.ts:196` **silently strips
them**, because `apps/api/src/schemas/auth.ts` has no `metadata` key and Zod
strips unknown keys by default. Landing page and `document.referrer` are not
captured at all; `git grep "document.referrer"` returns zero matches repo-wide.

## Analytics — PostHog records nothing

The only analytics on the site is the PostHog snippet in `apps/web/index.html`.
It **loads** and it **records nothing**. Measured against production, with event
requests aborted at the network layer so nothing was polluted:

| Probe                                                                  | Result                                                     |
| ---------------------------------------------------------------------- | ---------------------------------------------------------- |
| Snippet present on pre-rendered pages                                  | yes — `array.js` requested, **0 CSP violations**           |
| Library initialises                                                    | yes — `__loaded: true`, `config.js` + `surveys.js` fetched |
| Event POSTs on an **unblocked** load of `/`, 8 s                       | **0**                                                      |
| Event POSTs on SPA routes (`/waitlist`, `/pricing`)                    | **0**                                                      |
| Event POSTs after a manual `posthog.capture()`                         | **0**                                                      |
| `posthog.debug(true)` then `capture()`                                 | logs `set_config`, then **no capture line at all**         |
| Flush on `visibilitychange → hidden` / `pagehide`                      | **0** / **0**                                              |
| `history.pushState` — what `capture_pageview:'history_change'` keys on | **0**                                                      |
| Full navigation away                                                   | **0**                                                      |
| Any `/decide` or `/flags` call                                         | **0**                                                      |

Live runtime config: `autocapture: true`, `opt_out: false`, `is_capturing():
true`, `capture_pageview: "history_change"`, `defaults: "2026-05-30"`, and
**`get_explicit_consent_status(): "pending"`** — the leading suspect is a
defaults preset gating capture behind a consent call the site never makes.

It is **not** CSP (zero violations, assets load) and **not** the pre-rendering.
The only non-2xx on the homepage is `401 GET /auth/me`, which is the correct
signed-out response and should not be misattributed to analytics.

So the baseline for every client-side analytics metric is **zero events
recorded, for the entire life of the property**. Fixing it is tracked separately
because it touches the CSP-hashed inline script and cannot be verified while
deploys are frozen.

## Cost per organic signup — cannot be computed

Both inputs are missing:

1. **Organic signup count.** Needs a Search Console property (does not exist)
   _and_ signup attribution (stripped before it reaches the database). Until
   both exist, organic cannot be separated from direct at all.
2. **Cost.** No ad spend, agency fee or content cost is recorded anywhere in
   this repo, and there is nothing to read it from.

This line is repeated verbatim in every weekly report until it changes.

---

## What would falsify each number here

| Claim                      | Falsified by                                                                  |
| -------------------------- | ----------------------------------------------------------------------------- |
| No Search Console property | a verification tag appearing in the served HTML, or a GSC export              |
| 116 sitemap URLs deployed  | a successful deploy — the pending PRs take it to 136                          |
| 56 indexable pages         | any change to `EDITORIAL` in `packages/catalog/src/editorial.ts`              |
| 3 user accounts            | any signup; re-run the `railway ssh` count                                    |
| PostHog records nothing    | one event POST to `us.i.posthog.com` in a network trace                       |
| LCP figures                | a measurement from clean egress, or CrUX field data — either supersedes these |

## Still not reached

- **Bing Webmaster Tools** — not checked beyond confirming no verification file
  exists; no account state was inspected.
- **PostHog project dashboard** — whether session replay is on is a project
  setting the repo cannot see, and it was not checked. It matters: replay
  payloads bypass the `sanitize_properties` redaction.
- **CrUX / field data** for the apex — not queried.
- **Historic traffic** — nothing predating today was recoverable from any source.

## Re-measure cadence

Re-take this baseline when the Search Console property is verified — that is the
event that turns five "unavailable" rows into numbers, and the first 28 days
after it become the real acquisition baseline. Until then the weekly report
(`followups/seo-weekly-<date>.md`) carries the counts that _are_ obtainable.
