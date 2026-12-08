import { describe, expect, it } from 'vitest';
import Fastify from 'fastify';
import { registerSecurityHeaders } from '../src/security-headers.js';

async function appWithHeaders() {
  const app = Fastify();
  registerSecurityHeaders(app);
  app.get('/ping', async () => ({ ok: true }));
  // A route that sets its own CSP + Referrer-Policy (like the share preview).
  app.get('/html', async (_req, reply) => {
    reply.header('Content-Security-Policy', "default-src 'none'");
    reply.header('Referrer-Policy', 'no-referrer');
    return reply.type('text/html').send('<p>hi</p>');
  });
  await app.ready();
  return app;
}

describe('security headers', () => {
  it('sets the baseline hardening headers on every response', async () => {
    const app = await appWithHeaders();
    const res = await app.inject({ method: 'GET', url: '/ping' });
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(res.headers['strict-transport-security']).toContain('max-age=31536000');
    expect(res.headers['permissions-policy']).toContain('geolocation=()');
    expect(res.headers['cross-origin-opener-policy']).toBe('same-origin');
    await app.close();
  });

  it('never clobbers a header a route already set (per-route CSP wins)', async () => {
    const app = await appWithHeaders();
    const res = await app.inject({ method: 'GET', url: '/html' });
    // The route's own values survive…
    expect(res.headers['content-security-policy']).toBe("default-src 'none'");
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    // …while the baseline headers it didn't set are still applied.
    expect(res.headers['x-frame-options']).toBe('DENY');
    await app.close();
  });
});
