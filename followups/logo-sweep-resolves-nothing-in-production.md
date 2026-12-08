# The logo sweep runs in production and resolves almost nothing

**Status: Partially fixed 2026-09-16** — branch `fix/logo-resolution-and-trends`.
The coverage hole is closed at request time; the sweep's own yield problem is
diagnosed but **not** explained, and needs one command only the maintainer can run.

## The symptom

`GET https://api.nevarroapp.com/logo?domain=tldr.tech` → **404**, so `NewsletterLogo`
paints its initials chip. That chip is what "logos aren't loading" looks like.

Measured against production over the whole published catalog (573 domains):
**544 × 200, 29 × 404 (5.1%)**. `tldr.tech` is one of the 29.

## What the evidence actually said

The first theory was that `search_newsletter_logo` wasn't in the API's database —
the lookup in `routes/logo.ts` is the only table the API borrows from another
service and it was wrapped in a bare `catch { return null }`. **That was wrong**,
and worth recording as wrong:

- `api`, `search` and `worker` all point at the same `postgres.railway.internal/railway`.
- The sweep is armed (`LOGO_SWEEP_ENABLED=true` in `services/search/Dockerfile`)
  and demonstrably running.

The Railway logs for the `search` service are what settled it. Across **33 passes
over 8 days**:

|            |                             |
| ---------- | --------------------------- |
| `resolved` | **2**                       |
| `failed`   | **39**                      |
| `verified` | **0**, on every single pass |
| `scanned`  | 0 on 21 of 33 passes        |

Meanwhile the _same code_, run by hand from a laptop against the same catalog,
resolves `tldr.tech` correctly to `https://tldr.tech/apple-touch-icon-kf.png`
(180×180, verified live) and `followups/newsletter-logo-coverage.md` records it
resolving **87 of 215** domains in a local backlog sweep.

So the resolvers work; they do not work **from Railway**. That is an egress or
environment difference, and the sweep had no way to say so: `failed: 39` cannot
distinguish "these publishers have no icon" from "we could not reach their pages".

`scanned: 0` on most passes is the second half of the trap. The backoff was built
for a genuinely permanent tail and pushes a repeat failure out to 30 days, so once
the catalog had been swept once and mostly failed, **the whole catalog parked** and
no fix to the resolver could reach it for a month.

## What shipped

1. **A catalog-gated last-resort source in the API** (`services/publisher-icon.ts`).
   When both favicon services come up empty, `/logo` reads the icon the publication
   declares on its own page. Gated on membership of `@nevarro/catalog` — 575 hostnames
   compiled in, so the reachable host set is fixed at build time and a caller cannot
   add one. This is what fixes TLDR, and it does not depend on the sweep at all.
   `followups/newsletter-logo-coverage.md` rejected this for SSRF reasons; that
   reasoning was right about the unrestricted version and does not apply to a closed set.
2. **Publisher-CDN allowlist parity.** `logo_resolve.py` dropped every icon on
   `substackcdn.com` while `routes/logo.ts` explicitly allowed it — the stricter half
   of a pair whose job is to agree. Nine of the 29 live misses were that gap. A test
   now asserts the three copies are identical.
3. **Named failure reasons + a resolver version** (`logo_resolve.FailureReason`,
   `RESOLVER_VERSION`, stored on `search_newsletter_logo`). The sweep log now reads
   `reasons={'page_unreachable': 37}` instead of `failed: 39`, and a bumped resolver
   version re-opens parked domains instead of waiting out a backoff earned by a
   verdict a previous resolver made.
4. **The silent table catch is no longer silent** — a missing relation warns once
   per process and is distinguished from any other query failure.
5. **WebP width reading**, so an unmeasurable-but-real mark stops losing the ranking
   to a 32px favicon. (Checked and _not_ the Substack case: their `f_auto` URLs return
   progressive JPEG under our `Accept: image/*`, which was already measured correctly.)

## Still open — needs one command

**Why do the sweep's fetches fail from Railway and not from a laptop?** The obvious
candidate is datacenter-IP blocking (tldr.tech is behind Cloudflare), but that is a
guess and should not be written up as a finding.

The direct test is one command, and it was blocked by this environment's permission
classifier rather than by anything about the code:

```sh
railway ssh --service search "python -c \"import httpx; r=httpx.get('https://tldr.tech/', timeout=15, headers={'User-Agent':'FlimsiNewsletterCrawler/1.0 (+https://nevarroapp.com)'}); print(r.status_code, len(r.text))\""
```

- **200 + a big body** → egress is fine and the fault is elsewhere in the sweep.
- **403 / timeout** → Railway's egress is being challenged, and the fix is a
  different path out (a proxy, or resolving from the API service, which already
  reaches Google and DuckDuckGo successfully for 544 domains).

After the next deploy the new `reasons=` field in the sweep log answers most of this
on its own, without the manual step: a pass dominated by `page_unreachable` is the
egress story, one dominated by `no_icon_declared` is not.

## How to re-measure

**Serially.** `followups/newsletter-logo-coverage.md` warns that concurrent probing
makes Google rate-limit, which reads as a worse miss rate and gets locked into the
1-hour negative cache. The 5.1% above came from a 12-way sweep and happens to agree
with the documented 6.2%, but the 29-domain list should be re-confirmed one at a time
before and after the deploy.
