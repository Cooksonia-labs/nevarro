/**
 * Fail-closed guard for scripts that must never touch a production database.
 *
 * `prisma/seed-demo.ts` creates `demo@nevarroapp.com` with a password that is
 * hardcoded as a fallback, printed by `scripts/dev-start.sh`, and committed to
 * this repository. That is fine for a local box and catastrophic anywhere else:
 * nothing about `pnpm db:seed:demo` inspects where `DATABASE_URL` points, so a
 * shell that happens to carry the production URL seeds a fully-populated
 * account whose password is public knowledge.
 *
 * Two independent checks, because either alone has a hole. `NODE_ENV` is not
 * reliably set when a developer runs a one-off script, and a local `NODE_ENV`
 * with a remote `DATABASE_URL` is exactly the mistake worth catching. So the
 * host is checked too, and anything that isn't recognisably local is refused.
 *
 * The escape hatch is deliberately explicit and deliberately ugly: seeding a
 * remote database is a thing you should have to say out loud.
 */

/** Hosts that are unambiguously a local or compose-network database. */
const LOCAL_DB_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]', 'postgres', 'db']);

/** Set this to `1` to seed a non-local database on purpose. */
export const OVERRIDE_ENV_VAR = 'ALLOW_REMOTE_DEMO_SEED';

export interface DevOnlyGuardEnv {
  NODE_ENV?: string | undefined;
  DATABASE_URL?: string | undefined;
  [OVERRIDE_ENV_VAR]?: string | undefined;
}

export class DevOnlyGuardError extends Error {
  constructor(reason: string) {
    super(
      `${reason}\n\n` +
        'Seed scripts create privileged or publicly-credentialed accounts and ' +
        'belong only in a local database. ' +
        `If you really mean to run it here, set ${OVERRIDE_ENV_VAR}=1.`,
    );
    this.name = 'DevOnlyGuardError';
  }
}

/** The host portion of a Postgres URL, or null if it cannot be parsed. */
function databaseHost(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Throws unless this process is safe to seed into.
 *
 * Used by both seeds. `seed-demo.ts` creates an account whose password is
 * published in this repository; `seed.ts` creates an **administrator**.
 * Different risks, same rule — neither belongs anywhere but a local database —
 * so the messages name no particular seed.
 *
 * Note the unparseable-URL branch refuses rather than allows. A URL we cannot
 * read is a URL we cannot prove is local, and the whole point of this guard is
 * that "I couldn't tell" resolves to "no".
 */
export function assertDevOnlyDatabase(env: DevOnlyGuardEnv = process.env): void {
  if (env[OVERRIDE_ENV_VAR] === '1') return;

  if (env.NODE_ENV === 'production') {
    throw new DevOnlyGuardError('Refusing to seed: NODE_ENV is "production".');
  }

  const host = databaseHost(env.DATABASE_URL);
  if (host === null) {
    throw new DevOnlyGuardError(
      'Refusing to seed: DATABASE_URL is missing or could not be parsed, ' +
        'so it cannot be shown to be a local database.',
    );
  }
  if (!LOCAL_DB_HOSTS.has(host)) {
    throw new DevOnlyGuardError(
      `Refusing to seed: DATABASE_URL points at "${host}", which is not a local database.`,
    );
  }
}
