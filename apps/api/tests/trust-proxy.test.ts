import { describe, expect, it } from 'vitest';
import Fastify from 'fastify';
import { trustOneProxyHop } from '../src/trust-proxy.js';

/**
 * `request.ip` is the key every rate limiter in this codebase uses
 * (`plugins/rate-limit.ts`), so how it is derived is a security property, not a
 * detail. `rate-limits.test.ts` asserts the *consequence* — buckets separate,
 * a forged header does not mint a fresh one. This file asserts the *cause*, so
 * a resolver change is reported as "ip resolution moved" instead of surfacing
 * three routes away as a confusing 429.
 *
 * It exists because upgrading Fastify 5.8.5 → 5.12.1 silently changed exactly
 * this. That release swapped `proxy-addr` for `@fastify/forwarded` +
 * `ipaddr.js`, under which the *numeric* `trustProxy: 1` this app used to pass
 * is ignored: every request resolved to the socket peer, which in production is
 * the Railway edge — one shared bucket for the entire internet. No error, no
 * warning, and the type still checked.
 *
 * Deliberately asserts only what the app requires, never that the numeric form
 * is broken upstream: pinning someone else's bug means their fix fails our CI.
 */
describe('trustProxy — how request.ip is derived', () => {
  // Railway *appends* the peer address it observed, so the real client is the
  // LAST X-Forwarded-For entry and the peer is Railway's own edge.
  const EDGE = '10.0.0.5';

  async function ipFor(xForwardedFor: string): Promise<string> {
    const app = Fastify({ trustProxy: trustOneProxyHop });
    app.get('/x', async (request) => ({ ip: request.ip }));
    await app.ready();
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/x',
        remoteAddress: EDGE,
        headers: { 'x-forwarded-for': xForwardedFor },
      });
      return res.json<{ ip: string }>().ip;
    } finally {
      await app.close();
    }
  }

  it('resolves a client that sent no header of its own', async () => {
    // The edge appended it, so a bare value IS the client.
    expect(await ipFor('7.7.7.7')).toBe('7.7.7.7');
  });

  it('gives two different clients two different keys', async () => {
    // The whole point of the hop count. Collapse these and every limiter in
    // the app becomes one global bucket that the first noisy caller exhausts.
    const [a, b] = [await ipFor('7.7.7.7'), await ipFor('8.8.8.8')];
    expect(a).not.toBe(b);
    expect([a, b]).toEqual(['7.7.7.7', '8.8.8.8']);
  });

  it('ignores a forged leftmost entry and keys on what the edge observed', async () => {
    // The caller wrote `9.9.9.1` hoping for a fresh bucket; `203.0.113.7` is
    // the address Railway actually saw. Trusting every hop returns the forgery.
    expect(await ipFor('9.9.9.1, 203.0.113.7')).toBe('203.0.113.7');
  });

  it('never falls back to the proxy address itself', async () => {
    // The 5.12 regression in one assertion: when the hop count stops being
    // applied, every one of these silently becomes EDGE.
    for (const xff of ['7.7.7.7', '8.8.8.8', '9.9.9.1, 203.0.113.7']) {
      expect(await ipFor(xff)).not.toBe(EDGE);
    }
  });
});
