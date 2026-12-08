# The publisher-badge routing assertion can never pass

**Status: Open** — found 2026-09-12 while running the routing contract for the
public-newsletter-search branch. Pre-existing on `main`; not introduced by that
work, and deliberately not bundled into it.

## What happens

`bash scripts/verify-web-routing.sh` reports one failure, on every build:

```
Publisher badge (removed — must stay removed):
  ✓ /badge/stratechery.svg       no longer served as an SVG
  ✗ /badge/stratechery.svg still returns SVG markup — the badge endpoint is back
```

The two lines contradict each other, which is the tell.

## Why it fails, and why the product is fine

The badge endpoint really is gone. Measured against the built image:

```
status:         404
content-type:   text/html; charset=utf-8
```

The assertion at `scripts/verify-web-routing.sh:274` greps the response **body**
for `<svg`:

```sh
if contains "$(curl -s "$BASE/badge/stratechery.svg")" '<svg'; then
  fail "/badge/stratechery.svg still returns SVG markup — the badge endpoint is back"
fi
```

Caddy answers an unknown path with the pre-rendered `404.html`, and that page
carries the Nevarro **wordmark** and two icons as inline SVG:

```
<title>Page not found — Nevarro</title>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 178 48" …   ← the wordmark
<svg aria-hidden="true" viewBox="0 0 24 24" …                     ← a UI icon
```

So the check matches the site chrome on the 404 page, not a badge. Its sibling
assertion — the `Content-Type` one, two lines above — is the one doing real
work, and it passes.

This most likely started passing and then broke silently when `404.html` became
**pre-rendered**. Before that, the SPA shell was returned with an empty root div
and no inline SVG in the bytes; now the branded 404 is in the served HTML.

## Baselined, not assumed

Built an image from `origin/main` (`b15f7950`) with no search changes on it and
ran the same probe:

```
=== origin/main (NO search changes) ===
status:         404
contains <svg>: YES  -> the assertion FAILS on origin/main too (pre-existing)
```

## Why it matters

`verify-web-routing.sh` is the only check that runs the real Caddyfile against
the real dist, and it is a required status check in CI (`Docker image (web)`).
An assertion that cannot pass makes the whole script red on every run, which is
how a real routing regression gets scrolled past.

## The fix

Assert on something only a badge would have, not on `<svg` anywhere in the body.
Either is enough:

- Gate the body check on the response **not** being a 404, or
- Look for the badge's own markup rather than the tag — the emitter built the SVG
  from catalog data, so the publication's name in an SVG `<text>` element is a
  fingerprint the 404 page cannot produce.

Whichever is chosen, **prove the fixed assertion still bites** by re-adding a
stub `dist/badge/stratechery.svg` with `Content-Type: image/svg+xml` and
confirming the check goes red — a repaired assertion that merely stops failing is
the same bug pointing the other way.
