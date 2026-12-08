import Fastify from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { proxyImageRoutes } from '../src/routes/proxy-image.js';
import { isForbiddenAddress, isForbiddenHost } from '../src/utils/net-guard.js';

/** @type {import('fastify').FastifyInstance | null} */
let app = null;

afterEach(async () => {
  if (app) {
    await app.close();
    app = null;
  }
});

/** DNS stub: every hostname resolves to a public address. */
const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }];

/**
 * @param {typeof fetch} fetchImpl
 * @param {*} [lookup]
 */
async function buildApp(fetchImpl, lookup = publicLookup) {
  app = Fastify();
  await app.register(proxyImageRoutes({ fetchImpl, lookup }));
  return app;
}

describe('isForbiddenHost', () => {
  it('blocks loopback, private, and internal hosts', () => {
    for (const host of [
      'localhost',
      '127.0.0.1',
      '10.0.0.5',
      '172.16.1.1',
      '192.168.1.10',
      '169.254.169.254',
      '::1',
      'api.internal',
      'printer.local',
    ]) {
      expect(isForbiddenHost(host), host).toBe(true);
    }
  });

  it('allows public hosts', () => {
    for (const host of ['cdn.example.com', '93.184.216.34', 'substackcdn.com']) {
      expect(isForbiddenHost(host), host).toBe(false);
    }
  });

  it('blocks IPv4-mapped IPv6 internal addresses', () => {
    expect(isForbiddenAddress('::ffff:10.0.0.1')).toBe(true);
    expect(isForbiddenAddress('::ffff:93.184.216.34')).toBe(false);
  });
});

describe('GET /proxy/image', () => {
  it('requires a url parameter', async () => {
    const server = await buildApp(vi.fn());
    const res = await server.inject({ method: 'GET', url: '/proxy/image' });
    expect(res.statusCode).toBe(400);
  });

  it('rejects non-http protocols and private hosts', async () => {
    const fetchImpl = vi.fn();
    const server = await buildApp(fetchImpl);

    const file = await server.inject({
      method: 'GET',
      url: `/proxy/image?url=${encodeURIComponent('file:///etc/passwd')}`,
    });
    expect(file.statusCode).toBe(400);

    const internal = await server.inject({
      method: 'GET',
      url: `/proxy/image?url=${encodeURIComponent('http://169.254.169.254/latest/meta-data')}`,
    });
    expect(internal.statusCode).toBe(400);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('rejects hostnames that resolve to internal addresses (DNS rebinding)', async () => {
    const fetchImpl = vi.fn();
    const server = await buildApp(fetchImpl, async () => [{ address: '10.0.0.8', family: 4 }]);
    const res = await server.inject({
      method: 'GET',
      url: `/proxy/image?url=${encodeURIComponent('https://innocent-looking.example.com/x.png')}`,
    });
    expect(res.statusCode).toBe(400);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('blocks redirects that hop to internal addresses', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(null, {
          status: 302,
          headers: { location: 'http://127.0.0.1:6379/x.png' },
        }),
    );
    const server = await buildApp(fetchImpl);
    const res = await server.inject({
      method: 'GET',
      url: `/proxy/image?url=${encodeURIComponent('https://cdn.example.com/redirect.png')}`,
    });
    expect(res.statusCode).toBe(400);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('follows safe redirects and caps the hop count', async () => {
    let calls = 0;
    const fetchImpl = vi.fn(async () => {
      calls += 1;
      return new Response(null, {
        status: 302,
        headers: { location: `https://cdn.example.com/hop-${calls}.png` },
      });
    });
    const server = await buildApp(fetchImpl);
    const res = await server.inject({
      method: 'GET',
      url: `/proxy/image?url=${encodeURIComponent('https://cdn.example.com/loop.png')}`,
    });
    expect(res.statusCode).toBe(400); // too many redirects -> guard error
    expect(calls).toBe(4); // initial + 3 redirect hops
  });

  it('rejects upstream responses that are not images', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response('<html>not an image</html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        }),
    );
    const server = await buildApp(fetchImpl);
    const res = await server.inject({
      method: 'GET',
      url: `/proxy/image?url=${encodeURIComponent('https://cdn.example.com/x')}`,
    });
    expect(res.statusCode).toBe(415);
  });

  it('proxies image bytes with long-lived cache headers', async () => {
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    const fetchImpl = vi.fn(
      async () =>
        new Response(bytes, {
          status: 200,
          headers: { 'content-type': 'image/png', 'content-length': String(bytes.length) },
        }),
    );
    const server = await buildApp(fetchImpl);
    const res = await server.inject({
      method: 'GET',
      url: `/proxy/image?url=${encodeURIComponent('https://cdn.example.com/hero.png')}`,
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('image/png');
    expect(res.headers['cache-control']).toContain('max-age=86400');
    expect(res.rawPayload.equals(bytes)).toBe(true);
  });

  it('hangs up on an upstream that under-declares its size', async () => {
    // Content-Length is upstream's claim, not a fact. Before this the route
    // trusted it, then buffered the whole body with `arrayBuffer()` and checked
    // the size afterwards — so a host that lied (or used chunked encoding and
    // never stopped) could allocate unbounded memory in-process, on a route
    // that needs no account. 100 x 1MiB is well past the 5MiB cap.
    const CHUNK = new Uint8Array(1024 * 1024);
    let pulled = 0;
    const fetchImpl = vi.fn(
      async () =>
        new Response(
          new ReadableStream({
            pull(controller) {
              pulled += 1;
              if (pulled > 100) return controller.close();
              controller.enqueue(CHUNK);
            },
          }),
          {
            status: 200,
            // The lie: claims 10 bytes, sends 100MiB.
            headers: { 'content-type': 'image/png', 'content-length': '10' },
          },
        ),
    );
    const server = await buildApp(fetchImpl);
    const res = await server.inject({
      method: 'GET',
      url: `/proxy/image?url=${encodeURIComponent('https://cdn.example.com/bomb.png')}`,
    });

    expect(res.statusCode).toBe(413);
    // The point isn't just the status — it's that we stopped reading. Past the
    // 5MiB cap that's a handful of chunks, nowhere near the 100 on offer.
    expect(pulled).toBeLessThan(12);
  });

  it('maps upstream failure to 502', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error('boom');
    });
    const server = await buildApp(fetchImpl);
    const res = await server.inject({
      method: 'GET',
      url: `/proxy/image?url=${encodeURIComponent('https://cdn.example.com/x.png')}`,
    });
    expect(res.statusCode).toBe(502);
  });
});
