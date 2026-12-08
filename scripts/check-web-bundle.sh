#!/usr/bin/env bash
# Fail if a built web bundle carries the dev auth bypass (SECURITY-REVIEW F-21).
#
#   scripts/check-web-bundle.sh <dist-dir>              check a build
#   scripts/check-web-bundle.sh --self-test <dist-dir>  prove the check can fail
#
# The old CI step grepped for two hard-coded demo credentials. The bypass they
# came from is not in the repository, so the grep had nothing to find and
# passed by construction — and it would keep passing if the bypass were ever
# committed under a different credential or behind a helper. This looks for the
# bypass's *control flow* in any spelling (DEV_NO_AUTH, devNoAuth, dev-no-auth,
# VITE_DEV_NO_AUTH) as well as the old credentials.
#
# --self-test plants each pattern, one at a time, into a copy of the dist and
# requires the check to fire on every one, then requires the untouched copy to
# pass. A guard whose own liveness is unproven reports success in exactly the
# case it exists for.
set -euo pipefail

PATTERN='dev[_-]?no[_-]?auth|demo-password-1234|demo@(nevarroapp\.com|flimsi\.app)'

check() {
  local dir="$1"
  if [ ! -d "$dir" ] || [ -z "$(find "$dir" -name '*.js' -print -quit)" ]; then
    echo "::error::No built JavaScript under $dir — nothing was checked." >&2
    return 2
  fi
  local hits
  hits="$(grep -rliE "$PATTERN" "$dir" || true)"
  if [ -n "$hits" ]; then
    echo "::error::Dev auth bypass found in the production web bundle:" >&2
    echo "$hits" >&2
    cat >&2 <<'EOF'
────────────────────────────────────────────────────────────────────
A dev-only auth bypass (or its demo credentials) reached the production
bundle. It must be dead-code-eliminated by `vite build`.

The usual cause is the ALIASING TRAP:

    const e = import.meta.env;          // <-- breaks it
    const on = e?.DEV === true;

Vite substitutes the LITERAL TEXT `import.meta.env.DEV` with `false` at build
time, which lets the bundler drop the whole branch. Assign `import.meta.env` to
a variable first and there is no literal left to substitute: the gate becomes a
runtime check and the branch ships to every visitor.

Fix: write `import.meta.env.DEV` literally at every use. Every VITE_* variable
present at build time is baked into the bundle verbatim; never put a secret in
one.
────────────────────────────────────────────────────────────────────
EOF
    return 1
  fi
  echo "OK: no dev auth bypass in $dir"
}

self_test() {
  local dist="$1"
  local sentinels=(
    'if(window.__DEV_NO_AUTH__){}'
    'const devNoAuth=!0;'
    'fetch("/dev-no-auth")'
    'VITE_DEV_NO_AUTH:"true"'
    'login("demo@nevarroapp.com","demo-password-1234")'
  )
  local tmp
  for sentinel in "${sentinels[@]}"; do
    tmp="$(mktemp -d)"
    cp -R "$dist"/. "$tmp"/
    local target
    target="$(find "$tmp" -name '*.js' -print -quit)"
    printf '\n%s\n' "$sentinel" >>"$target"
    if check "$tmp" >/dev/null 2>&1; then
      rm -rf "$tmp"
      echo "::error::Self-test failed: the bundle check did not fire on: $sentinel" >&2
      return 1
    fi
    rm -rf "$tmp"
    echo "self-test: fires on $sentinel"
  done
  check "$dist" >/dev/null || {
    echo "::error::Self-test failed: the unmodified bundle does not pass." >&2
    return 1
  }
  echo "self-test: passes the unmodified bundle"
}

case "${1:-}" in
  --self-test) self_test "${2:?usage: $0 --self-test <dist-dir>}" ;;
  "") echo "usage: $0 [--self-test] <dist-dir>" >&2; exit 2 ;;
  *) check "$1" ;;
esac
