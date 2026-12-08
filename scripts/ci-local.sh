#!/usr/bin/env bash
# Reproduce the GitHub Actions gate locally.
#
# WHY THIS EXISTS
# ───────────────
# GitHub Actions is unavailable on this repo (billing), so every workflow run
# returns `startup_failure` at 0s and `main` is unprotected. Nothing is checking
# merges. This script is the substitute gate — run it before you merge, because
# right now it is the only thing standing between a broken commit and `main`.
#
# The commands below are TRANSCRIBED from `.github/workflows/ci.yml`, not
# re-authored. If you change one, change it there first and copy it here, or the
# two drift and this stops being evidence of anything.
#
# WHAT A SKIP MEANS
# ─────────────────
# A check that cannot run is NOT a check that passed. Postgres down means the
# API suite did not run, and reporting that as green is how a silent regression
# reaches production. So skips are reported loudly and change the exit code:
#
#   exit 0  every check in this script ran and passed
#   exit 1  something FAILED
#   exit 2  nothing failed, but something was SKIPPED — the gate is incomplete
#
# NOT COVERED HERE (needs a full stack; see the header of the CI file):
#   E2E (Playwright) · A11y (axe + Lighthouse) · Docker image builds ×4
# Those are the three that most often catch what the cheap checks miss, so a
# clean run here is necessary and not sufficient. `followups/` tracks the rest.

set -uo pipefail # deliberately NOT -e: run every check, then report all of them

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT" || exit 1

PASSED=(); FAILED=(); SKIPPED=()

c_red=$'\033[31m'; c_grn=$'\033[32m'; c_yel=$'\033[33m'; c_dim=$'\033[2m'; c_off=$'\033[0m'

# Run one check. Never pipe the command — a pipeline reports the LAST process's
# status, so `cmd | tee` would hand back tee's 0 and turn a red suite green.
run_check() {
  local label="$1"; shift
  printf '\n%s── %s %s\n' "$c_dim" "$label" "$c_off"
  local start=$SECONDS
  "$@"
  local status=$?
  local secs=$((SECONDS - start))
  if [ $status -eq 0 ]; then
    printf '%s✓ %s%s (%ss)\n' "$c_grn" "$label" "$c_off" "$secs"
    PASSED+=("$label")
  else
    printf '%s✗ %s — exit %d%s (%ss)\n' "$c_red" "$label" "$status" "$c_off" "$secs"
    FAILED+=("$label")
  fi
}

skip_check() {
  printf '\n%s⊘ %s — SKIPPED: %s%s\n' "$c_yel" "$1" "$2" "$c_off"
  SKIPPED+=("$1 ($2)")
}

# ── Lint + format check ────────────────────────────────────────────────────
# Two commands in one CI job, so both must pass for the job to count as passing.
lint_and_format() { pnpm lint && pnpm format:check; }
run_check "Lint + format check" lint_and_format

# ── Typecheck ──────────────────────────────────────────────────────────────
run_check "Typecheck" pnpm typecheck

# ── Web tests ──────────────────────────────────────────────────────────────
run_check "Web tests" pnpm --filter @nevarro/web test

# ── API tests ──────────────────────────────────────────────────────────────
# CI provisions pgvector/pgvector:pg16 and redis:7-alpine as service containers.
# Locally that is `docker compose up -d`. The suite creates its own isolated
# database, but the daemon has to be up and migrations applied first.
if ! docker info >/dev/null 2>&1; then
  skip_check "API tests" "Docker is not running — start it, then 'docker compose up -d'"
elif ! docker compose ps --status running --quiet postgres 2>/dev/null | grep -q .; then
  skip_check "API tests" "Postgres container is not up — run 'docker compose up -d'"
elif [ ! -f apps/api/.env ]; then
  skip_check "API tests" "apps/api/.env is missing — 'cp .env.example apps/api/.env'"
else
  api_tests() { pnpm db:migrate && pnpm --filter @nevarro/api test; }
  run_check "API tests" api_tests
fi

# ── Search service tests (Python) ──────────────────────────────────────────
# CI pins 3.12. The system python3 on this machine has been newer, which has no
# wheels for psycopg-binary/numpy — hence the explicit interpreter.
SEARCH_PYTEST="services/search/.venv/bin/pytest"
if [ -x "$SEARCH_PYTEST" ]; then
  search_tests() { (cd services/search && .venv/bin/pytest -q); }
  run_check "Search service tests (Python)" search_tests
elif command -v python3.12 >/dev/null 2>&1; then
  skip_check "Search service tests (Python)" \
    "no venv here — 'cd services/search && python3.12 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt'"
else
  skip_check "Search service tests (Python)" "python3.12 not found (CI pins 3.12)"
fi

# ── Detect-code-changes filter ─────────────────────────────────────────────
# Mirrors the `Filter self-test` step in the `changes` job. Cheap (no deps
# beyond git + python3) and it guards the switch that decides whether the rest
# of this list runs in CI at all.
if command -v python3 >/dev/null 2>&1; then
  run_check "Detect code changes (filter self-test)" bash scripts/test-detect-changes.sh
else
  skip_check "Detect code changes (filter self-test)" "python3 not found"
fi

# ── Summary ────────────────────────────────────────────────────────────────
printf '\n%s────────────────────────────────────────%s\n' "$c_dim" "$c_off"
printf '%s✓ passed  %d%s' "$c_grn" "${#PASSED[@]}" "$c_off"
[ ${#FAILED[@]}  -gt 0 ] && printf '   %s✗ failed  %d%s' "$c_red" "${#FAILED[@]}" "$c_off"
[ ${#SKIPPED[@]} -gt 0 ] && printf '   %s⊘ skipped %d%s' "$c_yel" "${#SKIPPED[@]}" "$c_off"
printf '\n'

if [ ${#FAILED[@]} -gt 0 ]; then
  printf '\n%sFAILED:%s\n' "$c_red" "$c_off"
  for f in "${FAILED[@]}"; do printf '  ✗ %s\n' "$f"; done
fi
if [ ${#SKIPPED[@]} -gt 0 ]; then
  printf '\n%sSKIPPED — these were NOT verified:%s\n' "$c_yel" "$c_off"
  for s in "${SKIPPED[@]}"; do printf '  ⊘ %s\n' "$s"; done
fi

printf '\n%sNot covered by this script at all: E2E (Playwright), A11y (axe + Lighthouse),\n' "$c_dim"
printf 'Docker image builds. A clean run here is necessary, not sufficient.%s\n' "$c_off"

if [ ${#FAILED[@]} -gt 0 ]; then
  printf '\n%sDo not merge.%s\n' "$c_red" "$c_off"
  exit 1
fi
if [ ${#SKIPPED[@]} -gt 0 ]; then
  printf '\n%sNothing failed, but the gate is incomplete — see SKIPPED above.%s\n' "$c_yel" "$c_off"
  exit 2
fi
printf '\n%sEvery check in this script passed.%s\n' "$c_grn" "$c_off"
exit 0
