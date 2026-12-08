import Fastify from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { logoRoutes, normalizeLogoHost } from '../src/routes/logo.js';

/** @type {import('fastify').FastifyInstance | null} */
let app = null;

afterEach(async () => {
  if (app) {
    await app.close();
    app = null;
  }
});

/**
 * @param {typeof fetch} fetchImpl
 * @param {((host: string) => Promise<string | null>) | undefined} [lookupLogoUrl]
 */
async function buildApp(fetchImpl, lookupLogoUrl) {
  app = Fastify();
  await app.register(logoRoutes({ fetchImpl, lookupLogoUrl }));
  return app;
}

/** A real PNG header carrying `width` in IHDR, so the route can measure it. */
function png(width) {
  const buf = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.write('IHDR', 12, 'latin1');
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(width, 20);
  return buf;
}

/** A single-entry ICO directory declaring `width` (0 in the field means 256). */
function ico(width) {
  const buf = Buffer.alloc(22);
  buf.writeUInt16LE(0, 0); // reserved
  buf.writeUInt16LE(1, 2); // type: icon
  buf.writeUInt16LE(1, 4); // one directory entry
  buf[6] = width === 256 ? 0 : width;
  return buf;
}

function imageResponse(bytes) {
  return new Response(bytes, { status: 200, headers: { 'content-type': 'image/png' } });
}

const notFound = () => new Response('missing', { status: 404 });
const isGoogle = (url) => String(url).includes('google.com');
const isPublisher = (url) => String(url).includes('substackcdn.com');

/**
 * Route every source explicitly so each test states what each one returns.
 * @param {{ google?: () => Response, ddg?: () => Response, publisher?: () => Response }} routes
 */
function router({ google = notFound, ddg = notFound, publisher = notFound }) {
  return vi.fn(async (url) => {
    if (isPublisher(url)) return publisher();
    return isGoogle(url) ? google() : ddg();
  });
}

describe('normalizeLogoHost', () => {
  it('strips protocol, path, query, and port down to a bare host', () => {
    expect(normalizeLogoHost('https://Stratechery.com/foo?x=1')).toBe('stratechery.com');
    expect(normalizeLogoHost('tldr.tech/ai')).toBe('tldr.tech');
    expect(normalizeLogoHost('example.com:8080')).toBe('example.com');
  });

  it('rejects non-hostnames', () => {
    for (const bad of ['', undefined, 'not a domain', 'localhost', 'no-dot', '../etc/passwd']) {
      expect(normalizeLogoHost(bad)).toBeNull();
    }
  });
});

describe('GET /logo', () => {
  it('rejects a missing or invalid domain without calling upstream', async () => {
    const fetchImpl = vi.fn();
    const server = await buildApp(fetchImpl);

    const missing = await server.inject({ method: 'GET', url: '/logo' });
    expect(missing.statusCode).toBe(400);

    const bad = await server.inject({ method: 'GET', url: '/logo?domain=localhost' });
    expect(bad.statusCode).toBe(400);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('serves the resolved logo with a long-lived cache header', async () => {
    const bytes = png(128);
    const server = await buildApp(router({ google: () => imageResponse(bytes) }));

    const res = await server.inject({ method: 'GET', url: '/logo?domain=served.example' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('image/png');
    expect(res.headers['cache-control']).toContain('max-age=604800');
    expect(res.rawPayload.equals(bytes)).toBe(true);
  });

  it('queries every source with the domain in a fixed upstream URL (no SSRF surface)', async () => {
    const fetchImpl = router({ google: () => imageResponse(png(128)) });
    const server = await buildApp(fetchImpl);
    await server.inject({ method: 'GET', url: '/logo?domain=sources.example' });

    const urls = fetchImpl.mock.calls.map((c) => String(c[0])).sort();
    expect(urls).toEqual([
      'https://icons.duckduckgo.com/ip3/sources.example.ico',
      'https://www.google.com/s2/favicons?domain=sources.example&sz=256',
    ]);
  });

  // The whole point of the multi-source cascade: services disagree wildly on
  // resolution for the same domain, and a 32px mark upscaled into an avatar slot
  // is the graininess this route exists to avoid.
  it('prefers the highest-resolution candidate regardless of which source served it', async () => {
    const big = png(256);
    const server = await buildApp(
      router({ google: () => imageResponse(ico(48)), ddg: () => imageResponse(big) }),
    );

    const res = await server.inject({ method: 'GET', url: '/logo?domain=ddgwins.example' });
    expect(res.statusCode).toBe(200);
    expect(res.rawPayload.equals(big)).toBe(true);
  });

  it('falls back to the other source when one has no icon', async () => {
    const bytes = ico(64);
    const server = await buildApp(router({ google: notFound, ddg: () => imageResponse(bytes) }));

    const res = await server.inject({ method: 'GET', url: '/logo?domain=onlyddg.example' });
    expect(res.statusCode).toBe(200);
    expect(res.rawPayload.equals(bytes)).toBe(true);
  });

  // Google answers 200 with a generic 16x16 globe for domains it has no icon
  // for, so a "successful" response is not evidence of a real logo. The hash
  // check catches today's asset; the size floor catches it even if that changes.
  it('treats a globe-sized Google placeholder as a miss rather than a logo', async () => {
    const server = await buildApp(router({ google: () => imageResponse(png(16)) }));
    const res = await server.inject({ method: 'GET', url: '/logo?domain=globe.example' });
    expect(res.statusCode).toBe(404);
  });

  it('404s rather than serving an icon too small to render sharply', async () => {
    const server = await buildApp(
      router({ google: () => imageResponse(png(31)), ddg: () => imageResponse(ico(16)) }),
    );

    const res = await server.inject({ method: 'GET', url: '/logo?domain=tiny.example' });
    expect(res.statusCode).toBe(404);
  });

  // 32x32 is the most common favicon size there is. The floor sat at 33 and so
  // rejected a real mark for roughly one newsletter in eighteen, which is a
  // monogram on screen. Slightly soft beats initials; 16px does not, which is
  // why the floor moved by one pixel and not down to nothing.
  it('serves a 32px mark rather than falling back to initials', async () => {
    const bytes = png(32);
    const server = await buildApp(router({ ddg: () => imageResponse(bytes) }));

    const res = await server.inject({ method: 'GET', url: '/logo?domain=thirtytwo.example' });
    expect(res.statusCode).toBe(200);
    expect(res.rawPayload.equals(bytes)).toBe(true);
  });

  // Google and DuckDuckGo are favicon *caches*; neither has a publisher's own
  // artwork, and for Substack-hosted titles they routinely have nothing at all.
  // The search service records `publication.logo_url` for exactly this.
  it('serves the publisher logo the search catalog recorded when the caches have nothing', async () => {
    const brand = png(600);
    const server = await buildApp(
      router({ publisher: () => imageResponse(brand) }),
      async () => 'https://substackcdn.com/image/fetch/abc/logo.png',
    );

    const res = await server.inject({ method: 'GET', url: '/logo?domain=honest.example' });
    expect(res.statusCode).toBe(200);
    expect(res.rawPayload.equals(brand)).toBe(true);
  });

  it('still ranks by resolution — a bigger favicon beats a smaller publisher logo', async () => {
    const bigger = png(256);
    const server = await buildApp(
      router({ google: () => imageResponse(bigger), publisher: () => imageResponse(png(64)) }),
      async () => 'https://substackcdn.com/image/fetch/abc/logo.png',
    );

    const res = await server.inject({ method: 'GET', url: '/logo?domain=ranked.example' });
    expect(res.rawPayload.equals(bigger)).toBe(true);
  });

  // The no-SSRF argument for this route is that it only ever fetches fixed
  // upstream hosts. A stored URL comes from another service's table, so it only
  // keeps that property if the host is allowlisted — a poisoned row must not be
  // able to point us anywhere new.
  it('never fetches a stored logo URL on a host outside the publisher allowlist', async () => {
    const fetchImpl = router({});
    const server = await buildApp(fetchImpl, async () => 'https://evil.example/internal');

    const res = await server.inject({ method: 'GET', url: '/logo?domain=poisoned.example' });
    expect(res.statusCode).toBe(404);
    const urls = fetchImpl.mock.calls.map((c) => String(c[0]));
    expect(urls.some((u) => u.includes('evil.example'))).toBe(false);
  });

  it('never fetches a stored logo URL over plain http', async () => {
    const fetchImpl = router({});
    const server = await buildApp(fetchImpl, async () => 'http://substackcdn.com/image/x.png');

    await server.inject({ method: 'GET', url: '/logo?domain=insecure.example' });
    const urls = fetchImpl.mock.calls.map((c) => String(c[0]));
    expect(urls.some((u) => u.startsWith('http://'))).toBe(false);
  });

  // The search service's sweep reads a site's own `<link rel="apple-touch-icon">`,
  // and those marks are served by the site itself rather than a publisher CDN.
  it("serves a stored icon hosted on the newsletter's own domain", async () => {
    const mark = png(180);
    const fetchImpl = vi.fn(async (url) =>
      String(url).includes('ownsite.example') && String(url).includes('apple-touch')
        ? imageResponse(mark)
        : notFound(),
    );
    const server = await buildApp(
      fetchImpl,
      async () => 'https://ownsite.example/apple-touch-icon.png',
    );

    const res = await server.inject({ method: 'GET', url: '/logo?domain=ownsite.example' });
    expect(res.statusCode).toBe(200);
    expect(res.rawPayload.equals(mark)).toBe(true);
  });

  it('serves a stored icon on a subdomain of the newsletter', async () => {
    const mark = png(256);
    const fetchImpl = vi.fn(async (url) =>
      String(url).startsWith('https://assets.sub.example/') ? imageResponse(mark) : notFound(),
    );
    const server = await buildApp(fetchImpl, async () => 'https://assets.sub.example/logo.png');

    const res = await server.inject({ method: 'GET', url: '/logo?domain=sub.example' });
    expect(res.rawPayload.equals(mark)).toBe(true);
  });

  // A near-miss that must not pass: `notsub.example` merely ends with the same
  // characters, it is not a subdomain of `sub.example`.
  it('rejects a stored icon on a host that only looks like the domain', async () => {
    const fetchImpl = router({});
    const server = await buildApp(fetchImpl, async () => 'https://notsub.example/logo.png');

    await server.inject({ method: 'GET', url: '/logo?domain=sub.example' });
    const urls = fetchImpl.mock.calls.map((c) => String(c[0]));
    expect(urls.some((u) => u.includes('notsub.example'))).toBe(false);
  });

  it('falls back to the favicon services when the catalog has no logo for the domain', async () => {
    const bytes = png(128);
    const server = await buildApp(router({ google: () => imageResponse(bytes) }), async () => null);

    const res = await server.inject({ method: 'GET', url: '/logo?domain=catalogmiss.example' });
    expect(res.statusCode).toBe(200);
    expect(res.rawPayload.equals(bytes)).toBe(true);
  });

  it('caches a resolved logo so a repeat request does not re-fetch', async () => {
    const fetchImpl = router({ google: () => imageResponse(png(128)) });
    const server = await buildApp(fetchImpl);

    const first = await server.inject({ method: 'GET', url: '/logo?domain=cached.example' });
    const second = await server.inject({ method: 'GET', url: '/logo?domain=cached.example' });
    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);
    // One round of sources for the first request, nothing for the second.
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('serves the same payload for every requested size', async () => {
    const bytes = png(256);
    const server = await buildApp(router({ google: () => imageResponse(bytes) }));

    const small = await server.inject({ method: 'GET', url: '/logo?domain=sizes.example&sz=32' });
    const large = await server.inject({ method: 'GET', url: '/logo?domain=sizes.example&sz=256' });
    expect(small.rawPayload.equals(bytes)).toBe(true);
    expect(large.rawPayload.equals(small.rawPayload)).toBe(true);
  });

  it('returns 404 when a source responds with a non-image', async () => {
    const html = () =>
      new Response('nope', { status: 200, headers: { 'content-type': 'text/html' } });
    const server = await buildApp(router({ google: html, ddg: html }));

    const res = await server.inject({ method: 'GET', url: '/logo?domain=nonimage.example' });
    expect(res.statusCode).toBe(404);
  });

  it('returns 404 when every source reports no icon', async () => {
    const server = await buildApp(router({}));
    const res = await server.inject({ method: 'GET', url: '/logo?domain=nologo.example' });
    expect(res.statusCode).toBe(404);
  });

  /**
   * `fallback=monogram` — the answer for a caller that cannot act on a 404.
   *
   * The web client can: its `onError` swaps in the initials chip. A mail client
   * cannot, and paints a broken-image glyph over the alt text instead. So the
   * digests ask for a picture of the chip, and everything else keeps the 404 —
   * an initials PNG would defeat the browser's own, better fallback.
   */
  describe('fallback=monogram', () => {
    it('serves a chip image instead of a 404 when asked for one', async () => {
      const server = await buildApp(router({}));
      const res = await server.inject({
        method: 'GET',
        url: '/logo?domain=nologo.example&fallback=monogram&name=No+Logo',
      });
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toBe('image/png');
      expect(res.rawPayload.subarray(0, 8)).toEqual(
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      );
    });

    it('still 404s for everyone who did not ask', async () => {
      const server = await buildApp(router({}));
      // Pinned separately from the test above because the two answers now share
      // a code path: a `fallback` check written the wrong way round would turn
      // every web miss into an image and silently disable `NewsletterLogo`'s
      // own chip, which nothing else here would notice.
      const res = await server.inject({ method: 'GET', url: '/logo?domain=nologo.example' });
      expect(res.statusCode).toBe(404);
    });

    it('answers a negative-cached miss with the chip too', async () => {
      // The second request is served from the miss cache, which is a different
      // branch from the one the first took — and the branch a real digest hits,
      // since a sweep renders many readers against the same popular domains.
      const server = await buildApp(router({}));
      const url = '/logo?domain=cached-miss.example&fallback=monogram&name=Cached+Miss';
      expect((await server.inject({ method: 'GET', url })).statusCode).toBe(200);
      const second = await server.inject({ method: 'GET', url });
      expect(second.statusCode).toBe(200);
      expect(second.headers['content-type']).toBe('image/png');
    });

    it('keys the chip on the name, so one domain can carry two senders', async () => {
      const server = await buildApp(router({}));
      const shot = (name) =>
        server.inject({
          method: 'GET',
          url: `/logo?domain=shared.example&fallback=monogram&name=${name}`,
        });
      const a = await shot('Alpha+Weekly');
      const b = await shot('Beta+Digest');
      // The miss cache is keyed on host alone; caching the image under that key
      // would serve Alpha's chip for Beta on the second call.
      expect(a.rawPayload.equals(b.rawPayload)).toBe(false);
    });
  });

  it('maps a total upstream failure to 502', async () => {
    const server = await buildApp(
      vi.fn(async () => {
        throw new Error('boom');
      }),
    );
    const res = await server.inject({ method: 'GET', url: '/logo?domain=throws.example' });
    expect(res.statusCode).toBe(502);
  });

  // An unreachable source tells us nothing about the domain, so a later request
  // must retry rather than be served a negative-cached 404.
  it('does not negative-cache when every source was unreachable', async () => {
    let fail = true;
    const fetchImpl = vi.fn(async (url) => {
      if (fail) throw new Error('offline');
      return isGoogle(url) ? imageResponse(png(128)) : notFound();
    });
    const server = await buildApp(fetchImpl);

    const down = await server.inject({ method: 'GET', url: '/logo?domain=flaky.example' });
    expect(down.statusCode).toBe(502);

    fail = false;
    const recovered = await server.inject({ method: 'GET', url: '/logo?domain=flaky.example' });
    expect(recovered.statusCode).toBe(200);
  });

  it('still serves a logo when one source errors and the other has one', async () => {
    const bytes = png(128);
    const server = await buildApp(
      vi.fn(async (url) => {
        if (isGoogle(url)) throw new Error('boom');
        return imageResponse(bytes);
      }),
    );

    const res = await server.inject({ method: 'GET', url: '/logo?domain=partial.example' });
    expect(res.statusCode).toBe(200);
    expect(res.rawPayload.equals(bytes)).toBe(true);
  });
});
