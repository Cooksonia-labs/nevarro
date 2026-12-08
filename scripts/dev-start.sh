#!/usr/bin/env bash
#
# Nevarro — one-command local startup for testers.
#
# Boots Postgres + Redis, prepares the environment and database, seeds a
# ready-to-explore demo account, starts the app, and opens it in your browser.
#
#   pnpm start:local      (or: bash scripts/dev-start.sh)
#
# Stop everything with Ctrl+C.
#
set -euo pipefail

# Always operate from the repo root (this script lives in scripts/).
cd "$(dirname "$0")/.."

say()  { printf '\n\033[1;36m▶ %s\033[0m\n' "$1"; }
fail() { printf '\n\033[1;31mERROR: %s\033[0m\n' "$1" >&2; exit 1; }

# 1. Tooling checks ----------------------------------------------------------
command -v docker >/dev/null 2>&1 \
  || fail "Docker isn't installed. Get Docker Desktop: https://docker.com/get-started — then re-run."
docker info >/dev/null 2>&1 \
  || fail "Docker is installed but not running. Open Docker Desktop, wait until it's ready, then re-run."

if ! command -v pnpm >/dev/null 2>&1; then
  say "Enabling pnpm (one-time)"
  corepack enable && corepack prepare pnpm@9.15.4 --activate \
    || fail "Couldn't enable pnpm. Install Node 20+ then run: corepack enable"
fi

# 2. Environment files -------------------------------------------------------
if [ ! -f .env ]; then
  say "Creating .env from .env.example"
  cp .env.example .env
fi
if [ ! -f apps/api/.env ]; then
  say "Creating apps/api/.env (Prisma reads this one)"
  cp .env.example apps/api/.env
fi

# 3. Dependencies ------------------------------------------------------------
if [ ! -d node_modules ]; then
  say "Installing dependencies (first run only — give it a minute)"
  pnpm install
fi

# 4. Database + Redis --------------------------------------------------------
say "Starting Postgres + Redis"
docker compose up -d --wait

say "Applying database migrations"
pnpm db:migrate

say "Seeding the demo account (demo@nevarroapp.com / demo-password-1234)"
pnpm --filter @nevarro/api db:seed:demo || echo "  (seed skipped — database already populated)"

# 5. Open the browser once the web server answers ----------------------------
URL="http://localhost:5173"
(
  for _ in $(seq 1 60); do
    if curl -fsS -o /dev/null "$URL" 2>/dev/null; then
      if   command -v open     >/dev/null 2>&1; then open "$URL"
      elif command -v xdg-open >/dev/null 2>&1; then xdg-open "$URL"
      elif command -v start    >/dev/null 2>&1; then start "$URL"
      fi
      break
    fi
    sleep 1
  done
) &

# 6. Newsletter discovery search service (the "Add new" panel) ---------------
# Optional: needs a one-time `python3 -m venv services/search/.venv &&
# services/search/.venv/bin/pip install -r services/search/requirements.txt`.
# Without it the inbox works fine but Add-new search shows connection errors.
SEARCH_PID=""
if lsof -tiTCP:8090 -sTCP:LISTEN >/dev/null 2>&1; then
  say "Search service already running on :8090"
elif [ -x services/search/.venv/bin/uvicorn ]; then
  say "Starting the newsletter search service (http://localhost:8090)"
  (cd services/search && exec .venv/bin/uvicorn app.main:app --port 8090) &
  SEARCH_PID=$!
  trap '[ -n "$SEARCH_PID" ] && kill "$SEARCH_PID" 2>/dev/null' EXIT
else
  echo "  (search service skipped — no services/search/.venv; Add-new search will be unavailable)"
fi

# 7. Run the app (foreground — Ctrl+C stops the dev servers) ------------------
say "Starting Nevarro — $URL will open in your browser shortly. Press Ctrl+C to stop."
pnpm dev
