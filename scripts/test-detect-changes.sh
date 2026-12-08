#!/usr/bin/env bash
#
# Nevarro — pin the `Detect code changes` filter in .github/workflows/ci.yml.
#
#   bash scripts/test-detect-changes.sh
#
# That job decides whether the expensive half of CI runs. It has one output and
# three possible answers, and for a week the answer it exists to produce was
# unreachable: `grep -v` exits 1 when it filters every line out — the docs-only
# case — and an un-overridden `run:` step executes under `bash -e`, so the
# script died before `emit false`. A docs-only PR failed the job instead of
# skipping work, and the required check stayed red, so it could never merge.
#
# Nothing caught that because nothing ran the script. This does.
#
# Two rules it follows, both learned the hard way:
#
#   1. It EXTRACTS the script body from ci.yml rather than restating it. A
#      hand-transcribed copy drifts from the one that runs, and then this file
#      is green about code nobody ships.
#   2. It asserts both directions. Cases that must answer `true` and cases that
#      must answer `false` are both here — a suite that only checks `true` would
#      have passed against the broken version on every input it tried.
#
# To confirm it still BITES, revert the `grep_rc` guard in ci.yml and re-run:
# the `docs-only` and `license` cases must FAIL. A green run against the broken
# script means this file is measuring nothing.
set -uo pipefail

CI_YML="${CI_YML:-.github/workflows/ci.yml}"
[ -f "$CI_YML" ] || { echo "not found: $CI_YML (run from the repo root)"; exit 2; }

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# --- pull the real `- id: filter` run: block out of the YAML -----------------
python3 - "$CI_YML" >"$WORK/filter.sh" <<'PY'
import sys

src = open(sys.argv[1], encoding="utf-8").read().split("\n")
try:
    i = next(n for n, l in enumerate(src) if l.strip() == "- id: filter")
    j = next(n for n in range(i, len(src)) if src[n].strip() in ("run: |", "run: |-"))
except StopIteration:
    sys.exit("could not locate the `- id: filter` step's run: block")

indent = len(src[j + 1]) - len(src[j + 1].lstrip())
body = []
for line in src[j + 1:]:
    if line.strip() and (len(line) - len(line.lstrip())) < indent:
        break
    body.append(line[indent:] if len(line) >= indent else line)
print("\n".join(body).rstrip())
PY

lines=$(wc -l <"$WORK/filter.sh" | tr -d ' ')
if [ "$lines" -lt 10 ]; then
  echo "EXTRACTION FAILED — got $lines lines. Refusing to report a pass."
  exit 2
fi
echo "extracted $lines lines from $CI_YML"
echo

fails=0

# Build a throwaway repo so BASE_SHA/HEAD_SHA are genuine commits and the
# script's own `git cat-file` / `git diff` run for real.
run_case() {
  local name="$1" expected="$2"; shift 2
  local repo="$WORK/repo-$name"
  mkdir -p "$repo"
  git -C "$repo" init -q
  git -C "$repo" config user.email test@example.com
  git -C "$repo" config user.name test
  mkdir -p "$repo/seed" && echo seed >"$repo/seed/seed.txt"
  git -C "$repo" add -A && git -C "$repo" commit -qm base
  local base; base="$(git -C "$repo" rev-parse HEAD)"

  local f
  for f in "$@"; do
    mkdir -p "$repo/$(dirname "$f")" && echo changed >"$repo/$f"
  done
  git -C "$repo" add -A && git -C "$repo" commit -qm head
  local head; head="$(git -C "$repo" rev-parse HEAD)"

  local out="$repo/gh_output"; : >"$out"
  local log rc emitted
  log="$(cd "$repo" && BASE_SHA="$base" HEAD_SHA="$head" GITHUB_OUTPUT="$out" \
         bash -e "$WORK/filter.sh" 2>&1)"; rc=$?
  emitted="$(grep -oE 'code=(true|false)' "$out" | tail -1)"

  if [ "$rc" -eq 0 ] && [ "$emitted" = "code=$expected" ]; then
    printf '  \033[1;32mPASS\033[0m  %-12s want code=%-5s\n' "$name" "$expected"
  else
    printf '  \033[1;31mFAIL\033[0m  %-12s want code=%-5s got exit=%s emitted=[%s]\n' \
      "$name" "$expected" "$rc" "${emitted:-none}"
    printf '%s\n' "$log" | sed 's/^/          | /' | tail -5
    fails=$((fails + 1))
  fi
}

# Must SKIP the expensive suite. Both of these failed the job outright before
# the grep_rc guard — they are the regression.
run_case docs-only false CLAUDE.md followups/README.md docs/thing.md
run_case license   false LICENSE

# Must RUN the expensive suite. `mixed` is the common case: ~37% of September's
# commits on main touched docs and code together.
run_case mixed     true  CLAUDE.md apps/api/src/server.ts
run_case code-only true  apps/api/src/server.ts
run_case nested-md true  docs/thing.md apps/web/src/main.tsx

# A grep failure that is NOT "filtered everything" (exit >1, e.g. somebody
# breaks the pattern) must fail SAFE to true. Swallowing it would skip the whole
# suite on a broken filter, which is the one outcome worse than the bug fixed
# here. The broken pattern has to be injected, so this case edits a copy.
sed -E "s/grep -vE '[^']*'/grep -vE '['/" "$WORK/filter.sh" >"$WORK/filter-broken.sh"
if cmp -s "$WORK/filter.sh" "$WORK/filter-broken.sh"; then
  echo "  FAIL  broken-regex  could not inject a bad pattern — case not exercised"
  fails=$((fails + 1))
else
  broken_out="$(BASE_SHA="" HEAD_SHA="" GITHUB_OUTPUT=/dev/stdout \
                bash -e "$WORK/filter-broken.sh" 2>&1 || true)"
  # BASE_SHA="" short-circuits to `emit true` before grep, so drive the
  # fragment directly with a real diff instead.
  repo="$WORK/repo-broken"; mkdir -p "$repo"
  git -C "$repo" init -q
  git -C "$repo" config user.email test@example.com
  git -C "$repo" config user.name test
  echo seed >"$repo/seed.txt"
  git -C "$repo" add -A && git -C "$repo" commit -qm base
  base="$(git -C "$repo" rev-parse HEAD)"
  echo changed >"$repo/CLAUDE.md"
  git -C "$repo" add -A && git -C "$repo" commit -qm head
  head="$(git -C "$repo" rev-parse HEAD)"
  out="$repo/gh_output"; : >"$out"
  broken_out="$(cd "$repo" && BASE_SHA="$base" HEAD_SHA="$head" GITHUB_OUTPUT="$out" \
                bash -e "$WORK/filter-broken.sh" 2>&1)"; broken_rc=$?
  broken_emitted="$(grep -oE 'code=(true|false)' "$out" | tail -1)"
  if [ "$broken_rc" -eq 0 ] && [ "$broken_emitted" = "code=true" ]; then
    printf '  \033[1;32mPASS\033[0m  %-12s want code=%-5s (fails safe)\n' "broken-regex" "true"
  else
    printf '  \033[1;31mFAIL\033[0m  %-12s want code=true got exit=%s emitted=[%s]\n' \
      "broken-regex" "$broken_rc" "${broken_emitted:-none}"
    printf '%s\n' "$broken_out" | sed 's/^/          | /' | tail -5
    fails=$((fails + 1))
  fi
fi

echo
if [ "$fails" -eq 0 ]; then
  printf '\033[1;32mall cases passed.\033[0m\n'
  exit 0
fi
printf '\033[1;31m%s case(s) failed.\033[0m\n' "$fails"
exit 1
