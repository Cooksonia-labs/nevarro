#!/usr/bin/env bash
#
# Nevarro — prove the live deployment actually serves the production domain.
#
#   bash scripts/verify-live.sh                    # checks nevarroapp.com
#   DOMAIN=staging.example.com bash scripts/verify-live.sh
#
# Runs the "Final launch verification" list from docs/GO-LIVE.md as a gate
# instead of a checklist. Every check either passes with its evidence printed
# or fails the script — there is no "probably fine" outcome.
#
# The check that matters most is the bundle origin one (§4). `VITE_API_URL` is
# baked into the JavaScript at build time, so changing the variable and
# restarting the web service leaves the OLD origin compiled into the bundle
# with no error anywhere. Nothing but reading the served asset catches that.
#
# §4's failure mode has historically been "never matches", so a green run does
# not prove it works. Prove it BITES — this must report §4 failing:
#
#   API_HOST=api.example.com bash scripts/verify-live.sh
#
set -uo pipefail

DOMAIN="${DOMAIN:-nevarroapp.com}"
API_HOST="${API_HOST:-api.$DOMAIN}"
SEARCH_HOST="${SEARCH_HOST:-search.$DOMAIN}"

WEB_URL="https://$DOMAIN"
API_URL="https://$API_HOST"
SEARCH_URL="https://$SEARCH_HOST"

# Long enough to catch a cold container, short enough that a black-holed DNS
# record fails in seconds rather than hanging the way the dangling apex A
# record did before the cutover.
TIMEOUT="${TIMEOUT:-20}"

pass_count=0
fail_count=0

say()  { printf '\n\033[1;36m▶ %s\033[0m\n' "$1"; }
ok()   { printf '  \033[1;32m✓\033[0m %s\n' "$1"; pass_count=$((pass_count + 1)); }
bad()  { printf '  \033[1;31m✗ %s\033[0m\n' "$1"; fail_count=$((fail_count + 1)); }
info() { printf '    %s\n' "$1"; }

# --- 1. DNS ------------------------------------------------------------------
say "DNS"
for host in "$DOMAIN" "$API_HOST" "$SEARCH_HOST"; do
  answer="$(dig +short "$host" 2>/dev/null | tr '\n' ' ' | sed 's/ *$//')"
  if [ -n "$answer" ]; then
    ok "$host → $answer"
  else
    bad "$host does not resolve"
  fi
done

# --- 2. Inbound mail is undisturbed -----------------------------------------
# The web records live in the same zone as the Email Routing MX records. A DNS
# edit that takes the site live and silently drops inbound mail is a trade
# nobody would accept knowingly, so assert it rather than assume it.
say "Inbound mail (MX)"
mx="$(dig +short MX "$DOMAIN" 2>/dev/null | tr '\n' ' ' | sed 's/ *$//')"
if [ -n "$mx" ]; then
  ok "MX present: $mx"
else
  bad "no MX on $DOMAIN — inbound newsletter delivery is broken"
fi

# --- 3. API readiness --------------------------------------------------------
# /ready, never /health. /health answers 200 unconditionally and does not touch
# Postgres — deliberately, so a database blip cannot restart-loop the
# container. That makes it useless as proof the API works.
say "API readiness"
ready_body="$(curl -fsS -m "$TIMEOUT" "$API_URL/ready" 2>/dev/null)"
ready_rc=$?
if [ $ready_rc -ne 0 ]; then
  bad "$API_URL/ready did not return success (curl exit $ready_rc)"
  info "a TLS error here usually means Railway has not finished issuing the certificate"
elif printf '%s' "$ready_body" | grep -q '"database":"ok"'; then
  ok "$API_URL/ready → $ready_body"
else
  bad "$API_URL/ready answered but the database is not ok: $ready_body"
fi

# --- 4. The served bundle carries the production API origin ------------------
say "Web bundle origin"
index_html="$(curl -fsS -m "$TIMEOUT" "$WEB_URL/" 2>/dev/null)"
index_rc=$?
if [ $index_rc -ne 0 ] || [ -z "$index_html" ]; then
  bad "could not fetch $WEB_URL/"
else
  ok "$WEB_URL/ served $(printf '%s' "$index_html" | wc -c | tr -d ' ') bytes of HTML"

  # The entry chunk plus everything Vite eagerly preloads — that graph contains
  # the api-client, which is where the baked origin lives. Grepping only
  # index.html would find nothing and pass a broken build.
  assets="$(printf '%s' "$index_html" \
    | grep -oE '(src|href)="/assets/[^"]+\.js"' \
    | sed -E 's/.*"(\/assets\/[^"]+)"/\1/' \
    | sort -u)"

  if [ -z "$assets" ]; then
    bad "no /assets/*.js referenced from index.html — is this really the SPA?"
  else
    # Chunks land in a FILE, and every grep below reads that file under
    # LC_ALL=C. Not a style preference — the two checks below are inert
    # without it.
    #
    # This used to accumulate the chunks into "$bundle" and pipe it to grep.
    # On macOS that matches NOTHING: BSD grep in a UTF-8 locale gives up on
    # the 1.8 MB minified stream, so the API-origin check reported
    # "api.nevarroapp.com is NOT in the bundle" on every run against a bundle
    # that contained it, and the localhost check below passed for the same
    # empty reason rather than because the bundle was clean. Same bytes, same
    # pattern, read from a file with LC_ALL=C: match.
    #
    # A check that can only ever return one answer is worse than no check.
    # If you touch this, run the negative control in the header and confirm
    # it FAILS before believing a green run.
    bundle_file="$(mktemp)"
    trap 'rm -f "$bundle_file"' EXIT
    for path in $assets; do
      curl -fsS -m "$TIMEOUT" "$WEB_URL$path" >>"$bundle_file" 2>/dev/null || continue
    done
    info "scanned $(printf '%s\n' "$assets" | wc -l | tr -d ' ') chunk(s), $(wc -c <"$bundle_file" | tr -d ' ') bytes"

    # -F: the host is a literal, so its dots cannot match an arbitrary char.
    if LC_ALL=C grep -qaF "$API_HOST" "$bundle_file"; then
      ok "production API origin ($API_HOST) is compiled into the bundle"
    else
      bad "$API_HOST is NOT in the bundle — the web service was restarted, not rebuilt"
      info "VITE_API_URL is a build arg; changing it requires a fresh deploy of the web service"
    fi

    # A bare 'localhost' appears in harmless places (error copy, vendored
    # code). A localhost *origin* is the actual failure — a dev URL baked in.
    #
    # The origin must carry a PORT (or be 127.0.0.1). Matching bare
    # `https?://localhost` failed a correct production bundle: react-router
    # ships `new URL(href, "http://localhost")` as the base for parsing a
    # relative path, plus an SSR fallback in `createBrowserURLImpl` that
    # `window.location.origin` overwrites in any browser. Neither is ever a
    # network origin, but both are origin-shaped, so this check reported
    # "a localhost origin is baked into the served bundle" against a bundle
    # whose VITE_* values were correct. That is the worse failure of the two:
    # this script is the only thing standing between a restarted-not-rebuilt
    # web service and a silently broken deploy, and a check that cries wolf on
    # every good deploy is a check nobody keeps running.
    #
    # Every real baked dev origin carries a port — `.env.example` and
    # `vite.config.ts` use :3000 (api), :8090 (search) and :5173 (web) — so
    # requiring one keeps the failure it exists for while dropping the
    # false positive. 127.0.0.1 is added because `assertProductionReady`
    # already treats it as a local hostname and the old pattern missed it
    # entirely, port or not.
    if LC_ALL=C grep -qaE 'https?://(localhost:[0-9]|127\.0\.0\.1)' "$bundle_file"; then
      bad "a localhost origin is baked into the served bundle"
      info "$(LC_ALL=C grep -oaE 'https?://(localhost:[0-9]+|127\.0\.0\.1(:[0-9]+)?)' "$bundle_file" | sort -u | head -5 | tr '\n' ' ')"
    else
      ok "no localhost origin in the served bundle"
    fi
  fi
fi

# --- 5. Search service -------------------------------------------------------
# The API degrades gracefully when search is down; the browser does not.
# Discover, "Add newsletters" and the onboarding subscribe step all break in
# the UI while the API reports perfect health.
say "Search service"
if curl -fsS -m "$TIMEOUT" -o /dev/null "$SEARCH_URL/health" 2>/dev/null; then
  ok "$SEARCH_URL/health → 200"
else
  bad "$SEARCH_URL/health unreachable — Discover and onboarding will break in the browser"
fi

# --- 5b. The directory is served from the APEX -------------------------------
# ADR 0004: the directory is a subdirectory of the apex, not a subdomain. That is
# an SEO decision — Google treats a subdomain as a substantially separate site, so
# authority earned by the largest body of content we publish would stop short of
# the homepage, pricing and comparison pages that need it.
#
# A decision nothing checks is reversible by accident, and the reversal would look
# like a routine infrastructure change. This fails if a directory path stops being
# served from the apex, and separately if a directory subdomain starts resolving.
say "directory on the apex"
for path in /newsletters /newsletter/stratechery /best/ai-newsletters; do
  code="$(curl -s -o /dev/null -m "$TIMEOUT" -w '%{http_code}' "$WEB_URL$path" 2>/dev/null)"
  if [ "$code" = "200" ]; then
    ok "$WEB_URL$path → 200"
  else
    bad "$WEB_URL$path returned $code — the directory must serve from the apex (ADR 0004)"
  fi
done

# A directory subdomain resolving at all means the decision was reversed. Checked
# separately from the 200s above: both could be true at once, which is the worst
# case — two live origins for one body of content.
for host in newsletters directory; do
  if host "$host.$DOMAIN" >/dev/null 2>&1; then
    bad "$host.$DOMAIN resolves — ADR 0004 says the directory is NOT a subdomain"
  else
    ok "$host.$DOMAIN does not resolve"
  fi
done

# --- 6. www redirects to the apex -------------------------------------------
say "www redirect"
www_code="$(curl -s -o /dev/null -m "$TIMEOUT" -w '%{http_code}' "https://www.$DOMAIN/" 2>/dev/null)"
www_to="$(curl -s -o /dev/null -m "$TIMEOUT" -w '%{redirect_url}' "https://www.$DOMAIN/" 2>/dev/null)"
case "$www_code" in
  301|308) ok "www.$DOMAIN → $www_code → ${www_to:-'(no Location header)'}" ;;
  200)     bad "www.$DOMAIN serves 200 instead of redirecting — two live origins split cookies and SEO" ;;
  *)       bad "www.$DOMAIN returned $www_code" ;;
esac

# --- Summary -----------------------------------------------------------------
printf '\n'
if [ "$fail_count" -eq 0 ]; then
  printf '\033[1;32m%s checks passed.\033[0m %s is live.\n' "$pass_count" "$DOMAIN"
  exit 0
fi
printf '\033[1;31m%s failed\033[0m, %s passed.\n' "$fail_count" "$pass_count"
exit 1
