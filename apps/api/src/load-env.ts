import { existsSync, readFileSync } from 'node:fs';

/**
 * Dev-only `.env` loader, imported for its side effect at the very top of the
 * API and worker entrypoints.
 *
 * The app reads `process.env` directly (see `config.ts`) and `tsx` does NOT
 * load `.env`, so without this the dev servers depend on the launching shell
 * having exported the env — which is brittle (a stale `R2_*` in the shell is
 * why local issue bodies silently failed). Here `.env` is the source of truth
 * for local dev.
 *
 * No-op in production, belt and braces. `.env` is git- and docker-ignored, so
 * the file should be absent from a deployed container — but that was not true:
 * the `.dockerignore` patterns matched only at the context root, so
 * `apps/api/.env` shipped inside the API and worker images, and this loader
 * dutifully overwrote every Railway-provided variable with a developer's local
 * values. Because that file also carried `NODE_ENV=development`, it disabled
 * `assertProductionReady` in the same stroke — the one check that would have
 * caught it. The ignore rules are fixed; this refuses to honour the file at all
 * in production, so a future leak degrades to dead weight rather than a
 * silently misconfigured deploy.
 */
function loadDotenv(path = '.env'): void {
  // Never load .env under the test runner — vitest provides its own env and a
  // stray dev .env would clobber the test DB / NODE_ENV. Same for production:
  // the platform is the only source of truth there.
  if (process.env.NODE_ENV === 'test' || process.env.NODE_ENV === 'production') return;
  if (!existsSync(path)) return;
  for (const raw of readFileSync(path, 'utf8').split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}

loadDotenv();
