import { describe, expect, it } from 'vitest';
import {
  DevOnlyGuardError,
  OVERRIDE_ENV_VAR,
  assertDevOnlyDatabase,
} from '../src/utils/dev-only-guard.js';

/**
 * `prisma/seed-demo.ts` creates `demo@nevarroapp.com` with a password that is
 * hardcoded as a fallback and printed by `scripts/dev-start.sh`. Nothing about
 * `pnpm db:seed:demo` looked at where `DATABASE_URL` pointed, so a shell that
 * happened to carry the production URL would seed a fully-populated account
 * whose password is public.
 */
describe('assertDevOnlyDatabase', () => {
  const local = 'postgresql://nevarro:nevarro@localhost:5432/nevarro';

  it('allows a local database', () => {
    expect(() =>
      assertDevOnlyDatabase({ NODE_ENV: 'development', DATABASE_URL: local }),
    ).not.toThrow();
  });

  it.each(['postgres', 'db', '127.0.0.1'])('allows the compose host %s', (host) => {
    expect(() =>
      assertDevOnlyDatabase({ DATABASE_URL: `postgresql://u:p@${host}:5432/nevarro` }),
    ).not.toThrow();
  });

  it('refuses when NODE_ENV is production, even against a local URL', () => {
    expect(() => assertDevOnlyDatabase({ NODE_ENV: 'production', DATABASE_URL: local })).toThrow(
      DevOnlyGuardError,
    );
  });

  // The mistake actually worth catching: a normal dev shell that happens to
  // have the production URL exported. NODE_ENV alone would wave this through.
  it('refuses a remote host regardless of NODE_ENV', () => {
    expect(() =>
      assertDevOnlyDatabase({
        NODE_ENV: 'development',
        DATABASE_URL: 'postgresql://u:p@containers-us-west-1.railway.app:5432/railway',
      }),
    ).toThrow(/not a local database/);
  });

  // "I couldn't tell" has to resolve to "no", or the guard is decorative.
  it.each([undefined, '', 'not-a-url'])('refuses an unusable DATABASE_URL (%s)', (url) => {
    expect(() => assertDevOnlyDatabase({ DATABASE_URL: url })).toThrow(DevOnlyGuardError);
  });

  it('yields to an explicit override', () => {
    expect(() =>
      assertDevOnlyDatabase({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://u:p@prod.example.com:5432/app',
        [OVERRIDE_ENV_VAR]: '1',
      }),
    ).not.toThrow();
  });

  it('does not treat a truthy-but-wrong override as consent', () => {
    expect(() =>
      assertDevOnlyDatabase({
        NODE_ENV: 'production',
        DATABASE_URL: local,
        [OVERRIDE_ENV_VAR]: 'true',
      }),
    ).toThrow(DevOnlyGuardError);
  });
});
