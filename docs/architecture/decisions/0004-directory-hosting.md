# ADR 0004 — Serve the newsletter directory as a subdirectory of the apex

- **Status:** Accepted
- **Date:** 2026-09-13

## Context

The directory is on course to be the largest body of content Nevarro publishes:
one page per publication, one per category, one per collection, one per
comparison. Where it is served decides whether the authority it earns lifts the
rest of the site.

The two shapes available:

- **Subdirectory on the apex** — `nevarroapp.com/newsletters/`,
  `/newsletter/<slug>/`, `/best/<collection>/`.
- **Subdomain** — `newsletters.nevarroapp.com`.

Nevarro already runs `api.` and `search.` as subdomains, so the pattern exists and
adding a third would look consistent. That is the argument for the wrong answer.

## Decision

**The directory is served as a subdirectory of the apex.** No directory subdomain
is created.

This is already how production serves it. Verified 2026-09-13, not assumed:

```
GET https://nevarroapp.com/                        200   CSP present
GET https://nevarroapp.com/pricing                 200   CSP present
GET https://nevarroapp.com/newsletters             200   CSP present
GET https://nevarroapp.com/newsletters/finance     200   CSP present
GET https://nevarroapp.com/newsletter/stratechery  200   CSP present
GET https://nevarroapp.com/best/ai-newsletters     200   CSP present
GET https://nevarroapp.com/sitemap.xml             200   CSP present

newsletters.nevarroapp.com   ENOTFOUND
directory.nevarroapp.com     ENOTFOUND
```

So this ADR records a decision the system already implements, which is the point:
the decision was implicit and therefore reversible by accident. It is now written
down with the reason.

### Why not the subdomain

Google treats a subdomain as a substantially separate site. Authority the
directory earns would largely stay on the directory, and the pages that need to
rank for "newsletter reader app" — the homepage, pricing, and the comparison pages
— are on the apex. Putting the biggest content asset somewhere its authority
cannot reach them gives the benefit away for an operational convenience.

The cost side is not free either. A subdomain is another Search Console property,
another Bing property, another sitemap, another CSP and set of security headers to
keep in step with the apex's, and a cookie-scope decision. `api.` and `search.`
are subdomains because they are _different services with different origins by
necessity_; the directory is the same content type as the marketing site, served
by the same build, to the same readers.

## Deferred: splitting the directory into its own deployment

There is a real idea inside the subdomain proposal that does not require one — the
directory could be its own deployment, rebuilt on a schedule, independent of the
SPA, with Cloudflare routing `/newsletters/*`, `/newsletter/*` and `/best/*` to it
by path. One host to Google, two deployments to us.

**Deferred, for three reasons.**

1. **It cannot be verified from here.** There is no Cloudflare credential in this
   environment — no `CF_*`/`CLOUDFLARE_*` variable, no `wrangler`, no `flarectl`,
   and the Cloudflare MCP servers are unauthenticated. A path-routing rule that
   cannot be exercised with a request is not a rule anyone should trust; the
   failure mode is a directory page 404ing on the largest body of content we
   publish.
2. **Most of the benefit is already held.** The directory pages are _already_
   pre-rendered static files served by Caddy out of `dist/`. They are not
   SPA-rendered, and nothing about serving them depends on the app at runtime. The
   only remaining coupling is the build: refreshing the directory needs a web
   deploy. That is the whole gain on offer — deploy cadence — against a second
   Railway service, a second Caddyfile, a second CSP and a new class of edge
   routing bug.
3. **The timing is wrong.** CI has been returning `startup_failure` in 0s for
   days, roughly thirty PRs are open and unmergeable, and production is frozen on
   a build that predates the directory search. Adding a second deployment surface
   while nothing can deploy is the wrong order of work.

### What would change this

Revisit when **all** of these hold:

- CI is green and deploys are flowing again.
- A Cloudflare credential exists that can create and read back path rules, so the
  routing can be proven with `curl` rather than asserted.
- The directory's refresh cadence has actually become a constraint — i.e. someone
  has wanted to republish it without shipping the app, and been blocked.

Until then the split is a cost with a deferred benefit.

## If this is ever overridden in favour of a subdomain

Recorded now so the cost is known before the decision rather than after. A
subdomain is a **permanent commitment** — moving back means redirecting every URL
and re-earning the authority — and it requires all of:

- **Separate Search Console and Bing properties**, and its own sitemap. The apex's
  property will not report on it.
- **Its own CSP and security headers**, matching or exceeding the apex's. The apex
  enforces a hash-pinned policy today; a public host shipped without one is a
  regression that will not be visible from the apex's reports.
- **A `COOKIE_DOMAIN` scoping decision, made explicitly.** Today
  `COOKIE_DOMAIN=nevarroapp.com` covers every subdomain, which means a directory
  subdomain would receive the session cookie on every crawler-visited,
  unauthenticated page view. That must not happen: the cookie has to be scoped to
  the app host, and that change has to be made _before_ the subdomain exists, not
  after.
- **Bidirectional linking** between the directory and the main site, since the
  internal link graph no longer does it for free.

## Consequences

- The directory's authority accrues to the apex, where the commercial pages are.
- One Search Console property, one CSP, one set of headers, one sitemap.
- A directory refresh requires a web deploy. Accepted, and revisited under the
  trigger conditions above.
- `scripts/verify-live.sh` now asserts the directory paths serve from the apex, so
  a future move to a subdomain fails a check rather than passing quietly.
