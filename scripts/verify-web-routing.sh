#!/usr/bin/env bash
# Prove the built web image routes the way the Caddyfile claims.
#
# This is the only check in the pipeline that runs the REAL Caddyfile against
# the REAL dist. `vite preview` serves the SPA with sirv and its own fallback
# rules, so it cannot see any of this — a green Lighthouse run says nothing
# about whether /nope is a 404.
#
# Everything here is asserted with curl rather than a browser, on purpose. The
# claims are about status lines and headers, which a browser would paper over
# by running the JavaScript that makes a 200 look like a 404 page.
#
# Usage:  bash scripts/verify-web-routing.sh [image-tag]
set -uo pipefail

IMAGE="${1:-nevarro-web:ci}"
# Derive the port from the checkout path: two worktrees running this at once
# must not kill each other's container and read it as an app bug.
PORT=$(( 8200 + $(pwd | cksum | cut -d' ' -f1) % 300 ))
NAME="nevarro-web-routing-$PORT"
BASE="http://localhost:$PORT"
FAILURES=0

cleanup() { docker rm -f "$NAME" >/dev/null 2>&1 || true; }
trap cleanup EXIT

fail() {
  echo "  ✗ $1"
  FAILURES=$((FAILURES + 1))
}

status() { curl -s -o /dev/null -w '%{http_code}' "$BASE$1"; }

expect_status() {
  local path="$1" want="$2" got
  got=$(status "$path")
  if [ "$got" = "$want" ]; then
    printf '  ✓ %-24s %s\n' "$path" "$got"
  else
    fail "$path returned $got, expected $want"
  fi
}

# Substring test in pure shell, with NO pipe and NO grep.
#
# `… | grep -q needle` is the obvious way to write this and it is wrong here.
# `grep -q` exits the moment it matches, closing the pipe; the writer upstream
# takes a SIGPIPE and exits non-zero; and under `set -o pipefail` the pipeline
# reports THAT failure — so the check says "missing" about content that is
# present. It is size-dependent, so small responses pass and large ones fail,
# which is exactly how it surfaced: first the og:url assertion failed on a 37 KB
# page containing the string, and after moving the fetch into a variable the
# title assertion failed on the 77 KB home page instead. The bug just moved one
# process along. `case` has no second process to kill.
contains() {
  case "$1" in
    *"$2"*) return 0 ;;
    *) return 1 ;;
  esac
}

expect_body() {
  local path="$1" needle="$2" label="$3" body
  body=$(curl -s "$BASE$path")
  if contains "$body" "$needle"; then
    printf '  ✓ %-28s %s\n' "$path" "$label"
  else
    fail "$path is missing $label in the served HTML — got: $(printf '%s' "$body" | grep -oE '<title>[^<]*</title>' | head -1)"
  fi
}

# The inverse. Takes the body as an argument rather than fetching, so a caller
# checking several needles against one page pays for one request and cannot have
# two of its assertions disagree about which bytes they read.
refute_in() {
  local body="$1" needle="$2" label="$3"
  if contains "$body" "$needle"; then
    fail "$label — the served HTML contains '$needle'"
  else
    printf '  ✓ %-28s %s\n' "absent" "$label"
  fi
}

cleanup
docker run -d --name "$NAME" -p "$PORT:8080" -e PORT=8080 "$IMAGE" >/dev/null
for _ in $(seq 1 60); do
  curl -sf "$BASE/" >/dev/null 2>&1 && break
  sleep 1
done
curl -sf "$BASE/" >/dev/null 2>&1 || { echo "container never became ready"; docker logs "$NAME"; exit 1; }

echo "Routes the client router owns still serve the shell:"
for p in / /pricing /privacy /terms /login /signup /quiz /waitlist /landing \
         /home /inbox /settings /settings/digest /issue/abc123 /s/tok123 \
         /stack/tok123 /stacks/42 /admin/senders /reset-password /dashboard \
         /stats/advanced /recommendations /subscriptions /onboarding; do
  expect_status "$p" 200
done

echo
echo "Unknown paths are a real 404 — asserted on the STATUS, never the body."
echo "(The body is byte-identical to a 200: it is the same shell. Grepping it"
echo " for 'Page not found' passes just as happily on the bug this replaced.)"
for p in /nope /prcing /pricingg /issue /random/deep/path /settings/nonsense; do
  expect_status "$p" 404
done

echo
echo "Dev fixture routes are not reachable in a production build:"
for p in /dev/components /dev/inbox-fixtures; do
  expect_status "$p" 404
done

echo
echo "The 404 keeps the security headers:"
# It boots the whole SPA on a path an attacker chooses, so it is the last
# response that should be missing a CSP. `handle_errors` silently dropped all
# of these — that is why the 404 lives in the main chain.
NOT_FOUND_HEADERS=$(curl -sI "$BASE/nope")
for h in "content-security-policy" "strict-transport-security" "x-frame-options" \
         "x-content-type-options" "referrer-policy"; do
  if contains "$(printf '%s' "$NOT_FOUND_HEADERS" | tr 'A-Z' 'a-z')" "$h:"; then
    printf '  ✓ %s\n' "$h"
  else
    fail "404 response is missing $h"
  fi
done
if contains "$(printf '%s' "$NOT_FOUND_HEADERS" | tr 'A-Z' 'a-z')" 'server:'; then
  fail "404 response advertises the server software (-Server did not apply)"
else
  echo "  ✓ no Server header"
fi

echo
echo "Pre-rendered pages carry their own head IN THE SERVED BYTES:"
# This is the whole point of pre-rendering and it cannot be checked in a
# browser — the browser runs page-meta.ts's effect and every route looks
# correct. curl sees what a crawler that does not execute JavaScript sees.
expect_body / '<title>Nevarro — Discover and read newsletters worth your time</title>' 'its own <title>'
expect_body /pricing '<title>Pricing — Nevarro</title>' 'its own <title>'
expect_body /privacy '<title>Privacy policy — Nevarro</title>' 'its own <title>'
expect_body /terms '<title>Terms of service — Nevarro</title>' 'its own <title>'
expect_body /quiz '<title>Newsletter cost quiz — Nevarro</title>' 'its own <title>'
expect_body /login '<title>Log in — Nevarro</title>' 'its own <title>'
expect_body /signup '<title>Sign up — Nevarro</title>' 'its own <title>'

expect_body / 'rel="canonical" href="https://nevarroapp.com/"' 'a self-referencing canonical'
expect_body /pricing 'rel="canonical" href="https://nevarroapp.com/pricing"' 'a self-referencing canonical'
expect_body /privacy 'rel="canonical" href="https://nevarroapp.com/privacy"' 'a self-referencing canonical'
expect_body /pricing 'property="og:url" content="https://nevarroapp.com/pricing"' 'a per-page og:url'
expect_body / '<h1' 'a real <h1>'
expect_body /pricing '<h1' 'a real <h1>'

# The 404 body is now pre-rendered too, and must NOT claim a canonical — it
# renders for arbitrary URLs, so one would tell a crawler that every mistyped
# path is a real page.
expect_body /nope 'Page not found' 'the branded NotFound without JavaScript'
if contains "$(curl -s "$BASE/nope")" 'rel="canonical"'; then
  fail "/nope claims a canonical — every mistyped path would look like a real page"
else
  echo "  ✓ /nope                        claims no canonical, correctly"
fi

# The shell must NOT have been pre-rendered over: a hard refresh of an authed
# route would paint the marketing hero for a frame before React wiped it.
if contains "$(curl -s "$BASE/home")" '<div id="root"></div>'; then
  echo "  ✓ /home                        still gets the empty SPA shell"
else
  fail "/home did not get an empty shell — it is being served a pre-rendered page"
fi

# A trailing-slash redirect would fork the live URL away from the canonical the
# page claims and from the sitemap. Flat .html files exist to prevent this.
REDIR=$(curl -s -o /dev/null -w '%{redirect_url}' "$BASE/pricing")
if [ -z "$REDIR" ]; then
  echo "  ✓ /pricing                     served directly, no trailing-slash redirect"
else
  fail "/pricing redirected to $REDIR — the canonical URL has forked"
fi

echo
echo "The newsletter directory:"
expect_status /newsletters 200
expect_status /newsletters/page/2 200
expect_status /newsletters/ai 200
expect_status /newsletter/stratechery 200
expect_status /newsletter/tldr-web-dev 200
expect_body /newsletters '<title>Newsletter directory — Nevarro</title>' 'its own <title>'
expect_body /newsletters/ai '<title>AI newsletters — Nevarro</title>' 'a per-category <title>'
expect_body /newsletter/stratechery '<title>Stratechery — newsletter — Nevarro</title>' 'a per-publication <title>'
expect_body /newsletter/stratechery 'Ben Thompson' 'the author, in the served bytes'
expect_body /newsletter/stratechery 'Request a correction or removal' 'the publisher opt-out link'
expect_body /newsletter/stratechery 'rel="canonical" href="https://nevarroapp.com/newsletter/stratechery"' 'a self-referencing canonical'

# Page 2 must canonicalise to ITSELF. Canonicalising it back to page 1 is the
# common shortcut and it tells a crawler the other 213 publications do not exist.
expect_body /newsletters/page/2 'rel="canonical" href="https://nevarroapp.com/newsletters/page/2"' 'a SELF-referencing canonical'

# A publication with no hand-written editorial is built but not offered.
expect_body /newsletter/dezeen 'content="noindex' 'a noindex tag'
if contains "$(curl -s "$BASE/newsletter/dezeen")" 'rel="canonical"'; then
  fail "/newsletter/dezeen is noindex but still claims a canonical"
else
  echo "  ✓ /newsletter/dezeen           noindex, and claims no canonical"
fi

# A slug that is not in the catalog is a real 404, not an empty page.
expect_status /newsletter/not-a-real-publication 404
expect_status /newsletters/not-a-category 404
expect_status /newsletters/page/999 404

# The directory pages nest, so dist/newsletters is a real directory. If
# try_files tried {path} first, this would 301 to /newsletters/ and fork the
# index away from its own canonical.
REDIR_DIR=$(curl -s -o /dev/null -w '%{redirect_url}' "$BASE/newsletters")
if [ -z "$REDIR_DIR" ]; then
  echo "  ✓ /newsletters                 no trailing-slash redirect"
else
  fail "/newsletters redirected to $REDIR_DIR — try_files order is wrong"
fi

# Public search is a query parameter on this page, not a route of its own, and
# these three assertions are the whole reason that works.
#
#   1. Caddy matches try_files on the PATH, so the query string is carried
#      through to the client rather than producing a 404 for a file that cannot
#      exist (`newsletters?q=climate.html`).
#   2. The search box is in the SERVED BYTES, so the page a crawler or a
#      JS-disabled reader gets already offers it — not only after hydration.
#   3. The canonical still names the bare URL. That is what consolidates every
#      `?q=` variant onto one page, and it is why this needed no robots rule —
#      a Disallow would stop a crawler ever reading the canonical.
expect_status '/newsletters?q=climate' 200
expect_body /newsletters 'type="search"' 'the search box, pre-rendered'
expect_body '/newsletters?q=climate' 'rel="canonical" href="https://nevarroapp.com/newsletters"' 'the bare canonical under a query'

# The opt-out form is reachable from every publication page.
expect_status /publishers/request 200

echo
echo "Curated collections:"
for p in /best/ai-newsletters /best/technology-newsletters /best/business-newsletters \
         /best/finance-newsletters /best/startup-newsletters; do
  expect_status "$p" 200
done
expect_body /best/ai-newsletters '<title>The best AI newsletters in 2026 — Nevarro</title>' 'the year in the TITLE'
expect_body /best/ai-newsletters 'rel="canonical" href="https://nevarroapp.com/best/ai-newsletters"' 'a year-free canonical'
expect_body /best/ai-newsletters 'newsletter/import-ai' 'a link to the entry’s directory page'
expect_body /best/ai-newsletters 'Jack Clark reads the papers closely' 'a written reason per entry'
# A list nobody wrote is a 404, not a thin page.
expect_status /best/crypto-newsletters 404
expect_status /best/anything-at-all 404

echo "Competitor comparisons:"
expect_status /compare/nevarro-vs-meco 200
expect_status /compare/nevarro-vs-nothing 404
expect_body /compare/nevarro-vs-meco 'Meco wins this' 'a row conceded to the competitor'
expect_body /compare/nevarro-vs-meco 'Pick Meco if' 'a case for choosing the competitor'
expect_body /compare/nevarro-vs-meco 'checked against their own pages on' 'the date it was verified'
# The date is READ FROM THE DATA, never typed here. `checkedOn` moves every time
# someone re-verifies the competitor claims against their live pages, and a
# literal in this script goes stale the moment they do — it was pinned at
# 2026-09-08 while the page had moved to 2026-09-13, so the check failed on a
# page that was more correct than the assertion.
#
# This stays strict: the date still has to appear in the SERVED HTML, so a
# pre-renderer that stopped interpolating it fails exactly as before. What it no
# longer does is encode a second copy of the answer.
checked_on=$(awk "/slug: 'nevarro-vs-meco'/,/checkedOn:/" \
  apps/web/src/pages/compare/comparisons.ts | grep -oE '[0-9]{4}-[0-9]{2}-[0-9]{2}' | head -1)
# An empty needle is contained in every string, so a failed read would make this
# assertion pass while checking nothing at all.
if [ -z "$checked_on" ]; then
  fail "could not read checkedOn from comparisons.ts — the date assertion would be vacuous"
else
  expect_body /compare/nevarro-vs-meco "$checked_on" 'the actual check date'
fi
expect_body /compare/nevarro-vs-meco 'docs.meco.app' 'a cited source'
# The claim the landing page used to make and no longer does.
if contains "$(curl -s "$BASE/")" 'native-feel iOS'; then
  fail "/ still claims a native mobile app that is in no store"
else
  echo "  ✓ /                            no longer claims an unshipped mobile app"
fi

# The publisher badge was REMOVED. These assertions are inverted on purpose: the
# old ones demanded /badge/<slug>.svg return 200 and the page carry an embed
# snippet, so leaving them in place would have failed the build for the fix. An
# SVG served from our own origin and built from catalog data executes script in
# our origin when fetched as a document, and the embed put a request-to-us on
# every visitor of every site that pasted it. Neither comes back.
echo "Publisher badge (removed — must stay removed):"
# A stale pre-render can leave the SVGs on disk after the emitter is gone, so
# check what is SERVED, not what the build script does.
#
# Three assertions, because the risk has two halves. The browser only executes
# an SVG as a document when it is SERVED as one, so the Content-Type is the
# security-relevant check; the status and the document shape are defence in
# depth against a file reappearing on disk under a different type.
expect_status /badge/stratechery.svg 404

BADGE_HEAD=$(curl -sI "$BASE/badge/stratechery.svg" | tr 'A-Z' 'a-z')
if contains "$BADGE_HEAD" 'image/svg'; then
  fail "/badge/stratechery.svg is still served as an SVG — the badge endpoint is back"
else
  echo "  ✓ /badge/stratechery.svg       not served with an SVG Content-Type"
fi

# Compare the DOCUMENT's opening bytes, NOT a substring.
#
# This previously read `contains "$body" '<svg'` and became a false positive the
# moment the 404 was pre-rendered: the branded NotFound renders inside
# PublicChrome, whose markup contains the inline Nevarro wordmark
# (`<svg ... viewBox="0 0 178 48">`) plus two icons. So the check matched the
# chrome of the very 404 that proves the badge is GONE, and failed the build for
# it. Verified against the built image: /badge/stratechery.svg returns 404,
# Content-Type text/html, body opening `<!doctype html`, <title>Page not
# found — Nevarro</title>, and no /srv/badge directory exists at all.
#
# An SVG document begins `<svg` or an XML declaration; an HTML document begins
# with its doctype. Whitespace is stripped so the comparison is about the first
# ELEMENT rather than the formatting.
BADGE_FIRST=$(printf '%s' "$(curl -s "$BASE/badge/stratechery.svg")" \
  | tr -d '[:space:]' | cut -c1-13 | tr 'A-Z' 'a-z')
case "$BADGE_FIRST" in
  '<svg'*|'<?xml'*)
    fail "/badge/stratechery.svg returns an SVG DOCUMENT — the badge endpoint is back" ;;
  '<!doctypehtml'*)
    echo "  ✓ /badge/stratechery.svg       is the HTML 404, not an SVG document" ;;
  *)
    fail "/badge/stratechery.svg returned an unexpected document type: '$BADGE_FIRST'" ;;
esac
# No publication page offers a copy-paste snippet, in EITHER shape.
#
# The `/badge/*` assertions above only cover the first version, the one served
# from our origin. The second — `PublisherLinkBack`, inline SVG, built by
# `src/lib/publisher-embed.ts` — needed no route at all, so every check above
# stayed green for the whole time it was live on nevarroapp.com. These are what
# would have caught it, and they read the rendered page rather than the repo.
#
# Fetched ONCE. Re-running curl per needle makes each assertion a statement
# about different bytes, and the one that matters is always the last to be
# written. The last two needles are shape checks, independent of whatever the
# next version gets named: escaped markup printed into the body IS the snippet,
# and `<pre>` is the block it has to sit in to be copyable.
echo
echo "Publication pages offer no publisher embed (either shape):"
PUB_BODY=$(curl -s "$BASE/newsletter/stratechery")
# Guard the guard: on an empty body or the wrong page every refutation below
# passes while proving nothing.
if ! contains "$PUB_BODY" 'Do you publish'; then
  fail "/newsletter/stratechery did not render the publication page — the checks below are vacuous"
fi
refute_in "$PUB_BODY" 'Put this on your site' 'no "Put this on your site" badge'
refute_in "$PUB_BODY" '/badge/stratechery.svg' 'no link to a /badge SVG'
refute_in "$PUB_BODY" 'Embed code' 'no embed-code offer'
refute_in "$PUB_BODY" 'Link to this page from your site' 'no link-back snippet offer'
refute_in "$PUB_BODY" 'loads nothing from us' 'no link-back explainer copy'
refute_in "$PUB_BODY" '&lt;a href=&quot;' 'no escaped markup handed to the publisher'
refute_in "$PUB_BODY" '<pre' 'no copy-paste <pre> block'
refute_in "$PUB_BODY" '<textarea' 'no copy-paste <textarea>'

echo
echo "Documents revalidate; only hashed assets are cached forever:"
# A stale pre-rendered page is not stale text, it is a white screen: it carries
# a hashed <script src> that the next deploy deletes.
for p in / /pricing /robots.txt; do
  if contains "$(curl -sI "$BASE$p" | tr 'A-Z' 'a-z')" 'cache-control: no-cache'; then
    printf '  ✓ %-28s no-cache\n' "$p"
  else
    fail "$p has no no-cache Cache-Control — it will be heuristically cached"
  fi
done

echo
echo "Hashed assets are still served and still immutable:"
ASSET=$(printf '%s' "$(curl -s "$BASE/")" | grep -o '/assets/[^"]*\.js' | head -1)
if [ -z "$ASSET" ]; then
  fail "no hashed asset found in the served index.html"
else
  expect_status "$ASSET" 200
  if contains "$(curl -sI "$BASE$ASSET" | tr 'A-Z' 'a-z')" 'cache-control: public, max-age=31536000, immutable'; then
    echo "  ✓ immutable"
  else
    fail "$ASSET lost its immutable Cache-Control"
  fi
fi

echo
echo "Static files and every URL we submit in the sitemap resolve:"
for p in /robots.txt /sitemap.xml /favicon.ico /og-image.png /site.webmanifest /sw.js; do
  expect_status "$p" 200
done
# A sitemap entry that 404s is worse than no sitemap: it is a list of dead links
# handed directly to Google.
curl -s "$BASE/sitemap.xml" | grep -o '<loc>[^<]*' | sed 's|<loc>||' | while read -r loc; do
  p="${loc#https://nevarroapp.com}"
  [ -z "$p" ] && p=/
  got=$(status "$p")
  [ "$got" = "200" ] || echo "  ✗ SITEMAP $p returned $got"
done | tee /tmp/sitemap-check.$$
if grep -q '✗' /tmp/sitemap-check.$$ 2>/dev/null; then FAILURES=$((FAILURES + 1)); fi
rm -f /tmp/sitemap-check.$$

echo
if [ "$FAILURES" -gt 0 ]; then
  echo "FAILED: $FAILURES routing assertion(s)"
  exit 1
fi
echo "All routing assertions passed."
