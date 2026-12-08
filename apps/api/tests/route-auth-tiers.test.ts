import { describe, expect, it, vi } from 'vitest';
import { ASSET_ROUTES, EXEMPT_ROUTES, PUBLIC_ROUTES } from '../src/plugins/rate-limit.js';
import { createTestServer } from './helpers/test-server.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';

/**
 * The reverse of the boot guard in `plugins/rate-limit.ts`.
 *
 * That one fails `ready()` when a tier names a route that no longer exists. It
 * cannot catch the opposite and more dangerous drift: a *new* unauthenticated,
 * cost-bearing route gets only the loose global ceiling until someone remembers
 * to classify it. Nothing announces that omission.
 *
 * Authentication is not statically visible — `plugins/auth.ts` is a global
 * preHandler that only *populates* `request.user`, and enforcement is
 * `request.requireUser()` inside each handler. So an `onRoute` annotation could
 * only ever be a declaration, and a declaration can silently disagree with the
 * handler beside it. This observes instead: send an anonymous request at every
 * registered route and see whether `requireUser()` actually fires.
 *
 * Adding an unauthenticated route fails this test the first time it registers.
 */

/**
 * Unauthenticated by design, and defended by a targeted limiter built in the
 * route module rather than by a tier here. See `routes/auth.ts`.
 */
const SELF_LIMITED_ROUTES: ReadonlySet<string> = new Set([
  '/auth/login',
  '/auth/register',
  '/auth/forgot-password',
  '/auth/reset-password',
  '/auth/waitlist',
  // Publisher domain claims. Both carry the limiter built in
  // `routes/publisher-claim.ts` (10/hour/IP). `/check` needs it for a second
  // reason the others do not have: it makes an OUTBOUND DNS query per call, so
  // unlimited it is a free lookup amplifier aimed at any domain the caller names.
  '/publisher-claims',
  '/publisher-claims/check',
]);

/**
 * Unauthenticated, and cheap enough on anonymous input that the loose global
 * ceiling is the right ceiling: each one refuses, redirects or returns a
 * constant before it would touch the database or the network. Every entry needs
 * a one-line reason. If you cannot write one, the route belongs in
 * PUBLIC_ROUTES instead.
 */
const GLOBAL_TIER_OK: ReadonlySet<string> = new Set([
  '/auth/logout', // clears a cookie; reads nothing
  '/auth/google', // nanoid + state cookie + 302; the callback is the expensive half
  '/auth/apple', // same shape as /auth/google
  '/push/web/key', // returns a configured constant, or 503
  // Verifies a Stripe HMAC over the raw body and 400s before any other work, so
  // forged traffic is rejected at constant cost. It is *not* in EXEMPT_ROUTES:
  // that set is unbounded by design and every member there carries its own
  // limiter, which this route does not. If Stripe ever runs at a volume the
  // 600/min global ceiling could clip, move it there and add one in the same
  // change — see `followups/ddos-hardening-loose-ends.md`.
  '/webhooks/stripe',
]);

/**
 * Authenticated routes that sit on the tight public tier on purpose — a session
 * is not a spending limit, and both of these cost real work per call. Listed
 * rather than inferred so an *accidental* authed addition to PUBLIC_ROUTES
 * still surfaces.
 */
const AUTHED_ON_PUBLIC_TIER: ReadonlySet<string> = new Set([
  '/newsletters/about', // outbound request per uncached call
  '/stack/:token/subscribe', // writes subscription rows
]);

const CLASSIFIED: ReadonlySet<string> = new Set([
  ...EXEMPT_ROUTES,
  ...PUBLIC_ROUTES,
  ...ASSET_ROUTES,
  ...SELF_LIMITED_ROUTES,
  ...GLOBAL_TIER_OK,
]);

/** `/s/:token` -> `/s/probe`. Only the answering status matters, not the data. */
const probePath = (url: string): string => url.replace(/:[^/]+/g, 'probe').replace(/\*$/, 'probe');

const HOW_TO_FIX = [
  'Classify it in apps/api/src/plugins/rate-limit.ts, or in this file:',
  '  EXEMPT_ROUTES       platform healthcheck / provider webhook with its own HMAC + limiter',
  '  PUBLIC_ROUTES       costs real work (a DB read, an outbound fetch, a hash) on anonymous traffic',
  '  ASSET_ROUTES        fans out per page view (images, logos)',
  '  SELF_LIMITED_ROUTES carries its own createFixedWindowLimiter',
  '  GLOBAL_TIER_OK      refuses/redirects/returns a constant before any real work — say why',
  'If it was meant to be authenticated, the fix is `request.requireUser()` as the',
  'FIRST statement of the handler, before any schema parse.',
].join('\n');

// The full server pulls its whole routing table through the tsx transform, the
// same reason `rate-limits.test.ts` waives the 5s default for its boot test.
const FULL_SERVER_BOOT_TIMEOUT_MS = 60_000;

describe('rate-limit tier coverage (reverse direction)', () => {
  it(
    'classifies every route that answers an anonymous request',
    async () => {
      // Two OAuth callbacks and the Gmail callback exchange a code with an
      // upstream provider. Without this the probe makes real outbound requests
      // from the test suite. Rejecting is also informative: a route that reaches
      // for the network on anonymous input is exactly what PUBLIC_ROUTES is for.
      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockRejectedValue(new Error('network disabled in route-auth probe'));

      const { buildServer } = await import('../src/server.js');
      const { testConfig } = await import('./helpers/test-server.js');

      const app = await buildServer({
        config: testConfig,
        prisma: {} as never,
        signer: {} as never,
      });
      await app.ready();

      const unclassified: string[] = [];
      const misfiled: string[] = [];

      for (const { method, url } of app.rateLimitRouteInventory) {
        // Fastify auto-registers HEAD alongside GET, and OPTIONS is CORS.
        if (method === 'HEAD' || method === 'OPTIONS') continue;

        const res = await app.inject({
          method: method as 'GET',
          url: probePath(url),
          ...(method === 'GET' || method === 'DELETE' ? {} : { payload: {} }),
        });
        const authenticated = res.statusCode === 401;

        if (!authenticated && !CLASSIFIED.has(url)) {
          unclassified.push(`${method} ${url} -> ${res.statusCode}`);
        }
        if (authenticated && PUBLIC_ROUTES.has(url) && !AUTHED_ON_PUBLIC_TIER.has(url)) {
          misfiled.push(`${method} ${url}`);
        }
      }

      await app.close();
      fetchSpy.mockRestore();

      // Soft, so one kind of drift does not hide the other in the same run.
      expect
        .soft(
          unclassified,
          'Unauthenticated routes with no rate-limit tier — these get only the loose\n' +
            `global ceiling:\n${unclassified.join('\n')}\n\n${HOW_TO_FIX}`,
        )
        .toEqual([]);

      expect
        .soft(
          misfiled,
          'Authenticated routes added to PUBLIC_ROUTES without being named in\n' +
            'AUTHED_ON_PUBLIC_TIER. That is allowed but never accidental — the tier\n' +
            'costs them a 60/min per-IP ceiling. Either add the route there with a\n' +
            'reason, or drop it from PUBLIC_ROUTES and let the global tier hold it:\n' +
            `${misfiled.join('\n')}`,
        )
        .toEqual([]);
    },
    FULL_SERVER_BOOT_TIMEOUT_MS,
  );
});

/**
 * The admin tier the anonymous sweep above cannot see.
 *
 * That test distinguishes exactly two outcomes: 401 to an anonymous probe, or
 * classified-public. An `/admin/*` route that calls `requireUser()` but forgets
 * `requireAdmin` answers 401 anonymously, lands in the "authenticated" bucket,
 * and passes — while being readable by **every logged-in user**.
 *
 * That is not hypothetical drift. `requireAdmin` is copy-pasted into all five
 * admin modules with no shared helper, so a sixth is written by copying a fifth,
 * and the one line that matters is the easiest to drop. This probes with a real
 * logged-in NON-admin session and requires 403.
 */
describe('admin tier', () => {
  it('refuses every /admin/* route to a logged-in non-admin', async () => {
    const prisma = await setupTestDb();
    const app = await createTestServer({ prisma, config: {} });

    const registered = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email: `plain-${Date.now()}@example.com`, password: 'strong-pw-1234' },
    });
    const cookie = registered.cookies.find((c) => c.name === 'flimsi_session')!.value;

    const adminRoutes = app.rateLimitRouteInventory.filter(
      ({ url, method }) => url.startsWith('/admin/') && method !== 'HEAD' && method !== 'OPTIONS',
    );
    // If this ever hits zero the assertion below passes vacuously.
    expect(adminRoutes.length).toBeGreaterThan(0);

    const leaked: string[] = [];
    for (const { method, url } of adminRoutes) {
      const res = await app.inject({
        method: method as 'GET',
        url: probePath(url),
        headers: { cookie: `flimsi_session=${cookie}` },
        ...(method === 'GET' || method === 'DELETE' ? {} : { payload: {} }),
      });
      // 403 is the contract. 404 is acceptable only for a probe id that does not
      // exist — but only *after* the admin check, which these routes all do
      // first, so anything that is neither is a route missing its guard.
      if (res.statusCode !== 403) {
        leaked.push(`${method} ${url} -> ${res.statusCode}`);
      }
    }

    await app.close();
    await teardownTestDb();

    expect(leaked, `admin routes reachable by a non-admin:\n${leaked.join('\n')}`).toEqual([]);
  }, 60_000);
});
