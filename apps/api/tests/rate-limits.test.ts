import { describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { registerRateLimit } from '../src/plugins/rate-limit.js';
import { trustOneProxyHop } from '../src/trust-proxy.js';
import type { Config } from '../src/config.js';

/**
 * The API had burst limits on `/auth/*`, the inbound webhook and subscribe, and
 * nothing at all on the other ~120 routes — including `/proxy/image`, which is
 * unauthenticated and buffers up to 5 MB of an arbitrary fetched URL per call.
 *
 * The forged-header case below is the one that matters most. Every limiter in
 * this codebase keys on `request.ip`, and with Fastify's `trustProxy: true`
 * (what production ran) `request.ip` is the *leftmost* X-Forwarded-For entry —
 * which the caller writes. Rotating that header handed out a fresh bucket per
 * request, so the auth brute-force limiter, the password-reset mail-bomb
 * limiter and the webhook limiter were all decorative behind Railway's edge.
 * `server.ts` now pins trustProxy to a single hop; this locks that in.
 */

// Mirrors production: one trusted proxy in front, as Railway deploys it.
// IMPORTED, not redeclared — a local `= 1` here would still have read as
// "one hop" while resolving to the socket peer under Fastify 5.12, and the
// suite would have gone green against a server it no longer mirrors.
const TRUSTED_HOPS = trustOneProxyHop;

async function buildApp(limits: Partial<Config>): Promise<FastifyInstance> {
  const config = {
    RATE_LIMIT_GLOBAL_PER_MINUTE: 1_000_000,
    RATE_LIMIT_PUBLIC_PER_MINUTE: 1_000_000,
    RATE_LIMIT_ASSET_PER_MINUTE: 1_000_000,
    ...limits,
  } as Config;

  const app = Fastify({ trustProxy: TRUSTED_HOPS });
  registerRateLimit(app, { config });
  for (const url of ['/health', '/geo', '/proxy/image', '/issues']) {
    app.get(url, async () => ({ ok: true }));
  }
  await app.ready();
  return app;
}

/**
 * One request as the edge hands it to us. Railway *appends* the peer address it
 * observed, so the real client is the LAST entry — which is precisely why
 * trusting one hop defeats a spoof, and why a caller who sent no header of their
 * own arrives as a bare `X-Forwarded-For: <client>`.
 */
async function get(app: FastifyInstance, url: string, clientIp: string): Promise<number> {
  const res = await app.inject({
    method: 'GET',
    url,
    remoteAddress: '10.0.0.5',
    headers: { 'x-forwarded-for': clientIp },
  });
  return res.statusCode;
}

async function statuses(
  app: FastifyInstance,
  url: string,
  count: number,
  clientIp: string,
): Promise<number[]> {
  const out: number[] = [];
  for (let i = 0; i < count; i++) out.push(await get(app, url, clientIp));
  return out;
}

describe('rate limiting', () => {
  it('turns away a flood on an ordinary route once the global ceiling is hit', async () => {
    const app = await buildApp({ RATE_LIMIT_GLOBAL_PER_MINUTE: 3 });
    expect(await statuses(app, '/issues', 5, '1.1.1.1')).toEqual([200, 200, 200, 429, 429]);
    await app.close();
  });

  it('holds unauthenticated routes to the tighter public ceiling', async () => {
    const app = await buildApp({
      RATE_LIMIT_GLOBAL_PER_MINUTE: 100,
      RATE_LIMIT_PUBLIC_PER_MINUTE: 2,
    });
    // The public tier bites well before the global one.
    expect(await statuses(app, '/geo', 4, '2.2.2.2')).toEqual([200, 200, 429, 429]);
    // ...and it is scoped to public routes, not the whole surface.
    expect(await get(app, '/issues', '2.2.2.2')).toBe(200);
    await app.close();
  });

  it('gives the image routes their own ceiling, above the public one', async () => {
    const app = await buildApp({
      RATE_LIMIT_GLOBAL_PER_MINUTE: 100,
      RATE_LIMIT_PUBLIC_PER_MINUTE: 2,
      RATE_LIMIT_ASSET_PER_MINUTE: 4,
    });
    // One edition can pull dozens of images; the public ceiling would break the
    // reading view, so /proxy/image must not be limited at that rate.
    expect(await statuses(app, '/proxy/image', 6, '3.3.3.3')).toEqual([
      200, 200, 200, 200, 429, 429,
    ]);
    await app.close();
  });

  it('never limits the platform healthchecks', async () => {
    // A 429 on /health reads to Railway as an unhealthy instance and would pull
    // a working API out of rotation — the limiter causing the outage it prevents.
    const app = await buildApp({ RATE_LIMIT_GLOBAL_PER_MINUTE: 2 });
    expect(await statuses(app, '/health', 8, '4.4.4.4')).toEqual(Array(8).fill(200));
    await app.close();
  });

  it('limits requests for routes that do not exist', async () => {
    // Route scanning is exactly the traffic worth bounding, and an unmatched
    // path has no route pattern — so the fallback must be "limited", not "exempt".
    const app = await buildApp({ RATE_LIMIT_GLOBAL_PER_MINUTE: 2 });
    expect(await statuses(app, '/nope', 4, '5.5.5.5')).toEqual([404, 404, 429, 429]);
    await app.close();
  });

  it('answers a rejection with 429 and a Retry-After', async () => {
    const app = await buildApp({ RATE_LIMIT_GLOBAL_PER_MINUTE: 1 });
    await get(app, '/issues', '6.6.6.6');
    const res = await app.inject({
      method: 'GET',
      url: '/issues',
      remoteAddress: '10.0.0.5',
      headers: { 'x-forwarded-for': '6.6.6.6' },
    });
    expect(res.statusCode).toBe(429);
    expect(res.headers['retry-after']).toBe('60');
    expect(res.json()).toEqual({ error: 'too_many_requests', statusCode: 429 });
    await app.close();
  });

  it('does not hand out a fresh bucket for every forged X-Forwarded-For', async () => {
    const app = await buildApp({ RATE_LIMIT_GLOBAL_PER_MINUTE: 3 });

    // Every request claims a different origin IP. Under `trustProxy: true` each
    // one would land in its own bucket and all eight would return 200.
    const seen: number[] = [];
    for (let i = 0; i < 8; i++) {
      const res = await app.inject({
        method: 'GET',
        url: '/issues',
        remoteAddress: '10.0.0.5',
        headers: { 'x-forwarded-for': `9.9.9.${i}, 203.0.113.7` },
      });
      seen.push(res.statusCode);
    }

    expect(seen).toEqual([200, 200, 200, 429, 429, 429, 429, 429]);
    await app.close();
  });

  it('keys separate real clients into separate buckets', async () => {
    // The flip side of the test above: pinning the hop count must not collapse
    // every genuine caller behind the edge into one shared bucket.
    const app = await buildApp({ RATE_LIMIT_GLOBAL_PER_MINUTE: 2 });
    expect(await statuses(app, '/issues', 3, '7.7.7.7')).toEqual([200, 200, 429]);
    expect(await statuses(app, '/issues', 2, '8.8.8.8')).toEqual([200, 200]);
    await app.close();
  });

  // Every other test here builds a four-route stub; this one pulls in the whole
  // routing table (~50 modules through the tsx transform), which overruns
  // vitest's 5s default on a loaded machine. The wait is module loading, not the
  // assertion — hence the explicit timeout rather than a retry.
  const FULL_SERVER_BOOT_TIMEOUT_MS = 30_000;

  it(
    'names only routes the real server actually registers',
    async () => {
      // The boot guard in the plugin throws from onReady if a tier names a route
      // that no longer exists, so building the real server *is* the assertion.
      // Needs no database: nothing queries Postgres before ready().
      const { buildServer } = await import('../src/server.js');
      const { testConfig } = await import('./helpers/test-server.js');

      const app = await buildServer({
        config: testConfig,
        prisma: {} as never,
        signer: {} as never,
      });
      await expect(app.ready()).resolves.toBeDefined();
      await app.close();
    },
    FULL_SERVER_BOOT_TIMEOUT_MS,
  );

  it('fails at boot when a tier names a route that does not exist', async () => {
    // Proves the guard above can actually fail — a guard never seen to fire is
    // indistinguishable from one that is wired up wrong.
    const app = Fastify();
    registerRateLimit(app, {
      config: {
        RATE_LIMIT_GLOBAL_PER_MINUTE: 10,
        RATE_LIMIT_PUBLIC_PER_MINUTE: 10,
        RATE_LIMIT_ASSET_PER_MINUTE: 10,
      } as Config,
      assertRoutesExist: true,
    });
    // Deliberately register none of the routes the tiers name.
    await expect(app.ready()).rejects.toThrow(/not registered/);
    await app.close();
  });
});
