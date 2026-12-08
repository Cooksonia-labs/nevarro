# SEO weekly — 2026-09-13

> **Status: Reference** — measurements taken 2026-09-13. **Next check due 2026-09-20.**
> First weekly report. Its predecessor is the baseline,
> [`seo-baseline-2026-09-12.md`](seo-baseline-2026-09-12.md).
>
> Read "What regressed or flatlined" before anything else. It is first on purpose,
> and it stays first every week — a report that leads with its wins is a report
> nobody uses to decide anything.

## Evidence standard

Every number below is followed by the thing it was read from. A figure with no
source is not published, not estimated, and not carried forward from last week.

Three rules, enforced by `apps/api/scripts/seo-numbers.ts` rather than by good
intentions:

- **A failed measurement is reported as unavailable, never as zero.** "0 indexed
  pages" and "we could not ask" look identical in a table and mean opposite
  things. The script's sitemap fetch failed once during this run and was reported
  as unavailable; a retry returned 116. Had it defaulted to 0, this report would
  have opened with a fabricated catastrophe.
- **Organic and direct are never merged.** They are separate rows or they are not
  reported.
- **Counts that qualify and counts that disqualify stay separate.** Neither is
  folded into a single coverage figure.

---

## What regressed or flatlined

|                                                 |                                                                                                                                                                                                       |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Signups in the last 7 days: 0**               | Production `users`, via `railway ssh --service api`. Total is **3**, unchanged since **2026-09-05** — eight days.                                                                                     |
| **Sitemap URLs live: 116 — flat**               | `GET https://nevarroapp.com/sitemap.xml`, count of `<loc>`. Identical to the 2026-09-12 baseline. The build that raises this to 136 is written and open in an unmerged PR, so it is **not deployed**. |
| **Pages indexed by Google: still unmeasurable** | Second consecutive period. No Search Console property exists. This is not "zero indexed"; it is "nobody can see the number".                                                                          |
| **PostHog still records nothing**               | Unchanged from the baseline's nine-probe investigation. The library loads; no event has ever left the browser.                                                                                        |
| **Production is frozen**                        | 14 PRs are open and unmerged. CI returns `startup_failure` in **0s** on every run, so no PR can go green and nothing reaches production.                                                              |

The single most important line above is the last one. Every other flat number on
this page is downstream of it: the directory expansion, the structured data, the
comparison pages and the attribution table are all written, tested, and sitting in
unmerged branches. **Nothing measured here can move until CI runs again**, and
that is account-side, not code-side.

---

## The numbers

| Metric                                     | Value                   | Source                                                                 |
| ------------------------------------------ | ----------------------- | ---------------------------------------------------------------------- |
| Total accounts                             | 3                       | production `users`                                                     |
| Accounts created in window (7d)            | 0                       | production `users`, `created_at >= now() - 7d`                         |
| OAuth accounts                             | 1 of 3                  | production `users`, `google_id`/`apple_id` not null                    |
| First signup / most recent                 | 2026-08-19 / 2026-09-05 | production `users`                                                     |
| Attributed signups                         | **unavailable**         | `signup_attribution` is not deployed to production (PR #600, unmerged) |
| Unattributed signups                       | **unavailable**         | same                                                                   |
| Signups by referrer host                   | **unavailable**         | same                                                                   |
| Sitemap URLs (live)                        | 116                     | `GET https://nevarroapp.com/sitemap.xml`                               |
| Pages indexed by Google                    | **unavailable**         | no Search Console property                                             |
| Impressions / clicks / queries / positions | **unavailable**         | no Search Console property                                             |
| Ad / content / agency spend                | **unavailable**         | not recorded anywhere in this repo                                     |

### One honest number: cost per organic signup

**It cannot be computed, and it will read exactly this way every week until both
inputs exist.**

1. **Organic signups** — needs two things that do not exist yet. A Search Console
   property, absent; and the attribution table, written but undeployed. Note that
   even once `signup_attribution` is live, a referrer host of `www.google.com` is
   evidence of _a Google referral_ and nothing more precise. Separating organic
   search from direct is a Search Console question.
2. **Cost** — no ad spend, agency cost or content cost is recorded in this repo in
   any form.

A blended "signups ÷ some spend figure" would be a number with no traceable
source, which is the one thing this report may not print.

### Why the signup figures are not split by channel this week

`signup_attribution` does not exist in production, so there is no attributed /
unattributed split to report. When it does, the split is stated **three ways and
never as a percentage of total**: attributed, unattributed, total. One of the
three current accounts is OAuth, and **OAuth signups write no attribution row** —
so a "% organic" over total would understate organic by the size of a bucket
nobody sees. Recorded in
[`signup-attribution-coverage.md`](signup-attribution-coverage.md).

---

## How to reproduce this

```bash
pnpm --filter @nevarro/api seo-numbers                       # → /tmp/seo-numbers.json
pnpm --filter @nevarro/api seo-numbers -- --previous followups/seo-weekly-2026-09-13.md
```

The second form diffs against the snapshot embedded at the bottom of this file and
prints regressions and flatlines first. **The report carries its own numbers** so
next week's comparison cannot end up pointed at figures nobody published.

`DATABASE_URL` must reach the database being measured. From a laptop that is the
local dev database; production's host is internal-only, so the production figures
above were read with `railway ssh --service api -- node -e '…'` (read-only
queries) and transcribed. Closing that gap — running the script _inside_ the
service on a schedule — is the natural next step and is **deliberately not
scheduled yet**: a failing scheduled GitHub Action marks the Railway deploy
`SKIPPED` ([`dependabot-failure-blocks-railway-deploy.md`](dependabot-failure-blocks-railway-deploy.md)),
and with CI already dead that would compound the freeze. The sanctioned pattern
when it is worth doing is a Railway cron (`cronSchedule` + `restartPolicyType:
"NEVER"`, per `services/search/railway.crawl.json`) or a BullMQ repeatable job.

## Still not reached

Listed so the gaps are not mistaken for clean results.

- **Search Console / Bing verification.** Needs a token from the domain owner.
  Until then every search-side metric on this page stays `unavailable`, and month
  one becomes the baseline rather than a comparison.
- **`www.nevarroapp.com` → apex 301.** Needs a Cloudflare credential.
- **CI.** `startup_failure` in 0s on every run; no PR can go green.
- **INP.** Needs real interaction or CrUX field data. Not faked.
- **The LCP figures in the baseline remain lab numbers from a suspect vantage
  point** — this sandbox's egress IP is Cloudflare-flagged and the apex is
  proxied. Directionally useful, not authoritative.
- **PostHog.** Fixed in its own branch, unverifiable in production while deploys
  are frozen. Note its autocapture sends `$el_text` — newsletter subject lines on
  the inbox — so it must not be re-enabled before that is addressed.

---

## Snapshot

Machine-readable record of the figures published above, for next week's diff. Do
not hand-edit: regenerate with the script and paste.

```json seo-numbers
{
  "takenAt": "2026-09-13",
  "windowDays": 7,
  "signups": {
    "total": { "value": 3, "source": "production users table via railway ssh" },
    "inWindow": { "value": 0, "source": "production users table, last 7d, via railway ssh" },
    "attributed": {
      "unavailable": true,
      "reason": "signup_attribution not deployed to production (PR #600 unmerged)"
    },
    "unattributed": {
      "unavailable": true,
      "reason": "signup_attribution not deployed to production (PR #600 unmerged)"
    },
    "byReferrerHost": {
      "unavailable": true,
      "reason": "signup_attribution not deployed to production (PR #600 unmerged)"
    },
    "byLandingPath": {
      "unavailable": true,
      "reason": "signup_attribution not deployed to production (PR #600 unmerged)"
    }
  },
  "pages": {
    "sitemapUrls": {
      "value": 116,
      "source": "live https://nevarroapp.com/sitemap.xml, count of <loc>"
    },
    "indexedByGoogle": {
      "unavailable": true,
      "reason": "no Search Console property exists for nevarroapp.com"
    }
  },
  "searchConsole": {
    "impressions": {
      "unavailable": true,
      "reason": "no Search Console property exists for nevarroapp.com"
    },
    "clicks": {
      "unavailable": true,
      "reason": "no Search Console property exists for nevarroapp.com"
    },
    "topQueries": {
      "unavailable": true,
      "reason": "no Search Console property exists for nevarroapp.com"
    }
  },
  "spend": {
    "totalCents": {
      "unavailable": true,
      "reason": "no ad spend, agency cost or content cost is recorded anywhere in this repo"
    }
  },
  "costPerOrganicSignup": {
    "unavailable": true,
    "reason": "both inputs are missing: organic cannot be separated from direct (no Search Console property), and no spend is recorded"
  }
}
```
