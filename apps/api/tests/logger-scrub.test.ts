import { describe, expect, it } from 'vitest';
import { createLoggerOptions, scrubUrl } from '../src/logger.js';

describe('scrubUrl', () => {
  it('redacts the SES webhook token', () => {
    // `inbound-adapters.ts` authenticates SES on this param, and Fastify logs
    // `req.url` on every request — so the shared secret was written to the log
    // on each delivery, and again on every error.
    expect(scrubUrl('/api/email/inbound?provider=ses&token=super-secret')).toBe(
      '/api/email/inbound?provider=ses&token=%5BREDACTED%5D',
    );
  });

  it.each(['secret', 'key', 'signature'])('redacts ?%s=', (param) => {
    expect(scrubUrl(`/hook?${param}=abc123`)).not.toContain('abc123');
  });

  it('leaves ordinary URLs untouched', () => {
    expect(scrubUrl('/issues/abc/body')).toBe('/issues/abc/body');
    expect(scrubUrl('/inbox?filter=unread&cursor=xyz')).toBe('/inbox?filter=unread&cursor=xyz');
  });

  it('handles a missing url', () => {
    expect(scrubUrl(undefined)).toBeUndefined();
  });
});

describe('req serializer', () => {
  // A stand-in for a Fastify Request: a few useful fields plus the heavy,
  // circular internals (`raw`, `socket`, `server`) that must never be logged.
  function fakeRequest() {
    const socket: Record<string, unknown> = { remotePort: 54321 };
    const server: Record<string, unknown> = { name: 'fastify' };
    server.self = server; // circular, like app.server
    return {
      method: 'POST',
      url: '/api/email/inbound?provider=ses&token=super-secret',
      host: 'api.nevarroapp.com',
      ip: '203.0.113.7',
      socket,
      server,
      raw: { socket },
      body: { huge: 'x'.repeat(10_000) },
    };
  }

  function serialize(req: unknown) {
    const opts = createLoggerOptions({ NODE_ENV: 'production' } as never);
    const fn = (opts.serializers as { req: (r: unknown) => Record<string, unknown> }).req;
    return fn(req);
  }

  it('emits only the Fastify default fields, with the url scrubbed', () => {
    expect(serialize(fakeRequest())).toEqual({
      method: 'POST',
      url: '/api/email/inbound?provider=ses&token=%5BREDACTED%5D',
      host: 'api.nevarroapp.com',
      remoteAddress: '203.0.113.7',
      remotePort: 54321,
    });
  });

  // The regression this exists for: `{...request}` walked the request's getters
  // and dragged `raw` / `socket` / `server` into every logged line — a large
  // circular object rebuilt on every request the API serves.
  it('never leaks the request internals or the body', () => {
    const out = serialize(fakeRequest());
    for (const key of ['raw', 'socket', 'server', 'body']) {
      expect(out).not.toHaveProperty(key);
    }
    // Serialisable — a circular object here would throw or bloat every line.
    expect(() => JSON.stringify(out)).not.toThrow();
    expect(JSON.stringify(out).length).toBeLessThan(300);
  });
});
