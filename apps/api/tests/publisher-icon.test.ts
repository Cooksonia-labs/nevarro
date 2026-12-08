import Fastify, { type FastifyInstance } from 'fastify';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  PUBLISHER_CDN_HOSTS,
  declaredIconFor,
  isCatalogDomain,
  pickDeclaredIcon,
} from '../src/services/publisher-icon.js';
import { logoRoutes } from '../src/routes/logo.js';

let app: FastifyInstance | null = null;

afterEach(async () => {
  if (app) {
    await app.close();
    app = null;
  }
});

function png(width: number): Buffer {
  const buf = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.write('IHDR', 12, 'latin1');
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(width, 20);
  return buf;
}

const html = (body: string) =>
  new Response(body, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
const image = (bytes: Buffer) =>
  new Response(new Uint8Array(bytes), { status: 200, headers: { 'content-type': 'image/png' } });
const notFound = () => new Response('missing', { status: 404 });

describe('pickDeclaredIcon', () => {
  it('prefers an apple-touch-icon over a larger declared rel=icon', () => {
    // Rank, not size: an apple-touch-icon is a made mark, a rel=icon is often the
    // favicon the size floor rejects anyway.
    const page = `
      <link rel="icon" sizes="192x192" href="/icon-192.png">
      <link rel="apple-touch-icon" sizes="180x180" href="/apple.png">
    `;
    expect(pickDeclaredIcon(page, 'tldr.tech')).toBe('https://tldr.tech/apple.png');
  });

  it('picks the largest declared size among same-rel candidates', () => {
    const page = `
      <link rel="icon" sizes="16x16" href="/small.png">
      <link rel="icon" sizes="192x192" href="/big.png">
      <link rel="icon" sizes="32x32" href="/mid.png">
    `;
    expect(pickDeclaredIcon(page, 'tldr.tech')).toBe('https://tldr.tech/big.png');
  });

  it('accepts an icon on a publisher CDN the API is willing to fetch', () => {
    // The bug this whole change exists for: every Substack publication serves its
    // apple-touch-icons from substackcdn.com, which the API allows.
    const page =
      '<link rel="apple-touch-icon" sizes="180x180" href="https://substackcdn.com/image/fetch/x/apple-touch-icon-180x180.png">';
    expect(pickDeclaredIcon(page, 'aliedwards.substack.com')).toBe(
      'https://substackcdn.com/image/fetch/x/apple-touch-icon-180x180.png',
    );
  });

  it('drops an icon on an unrelated third-party host', () => {
    // Real case: techcabal.com serves its mark from mjedge.net, which the API
    // would refuse — so returning it would be returning something we ignore.
    const page = '<link rel="apple-touch-icon" href="https://c76c.mjedge.net/mark.png">';
    expect(pickDeclaredIcon(page, 'techcabal.com')).toBeNull();
  });

  it('accepts a subdomain of the publication and rejects http', () => {
    expect(
      pickDeclaredIcon('<link rel="icon" href="https://assets.tldr.tech/m.png">', 'tldr.tech'),
    ).toBe('https://assets.tldr.tech/m.png');
    expect(
      pickDeclaredIcon('<link rel="icon" href="http://tldr.tech/m.png">', 'tldr.tech'),
    ).toBeNull();
  });

  it('ignores a mask-icon, and falls back to og:image only as a last resort', () => {
    expect(pickDeclaredIcon('<link rel="mask-icon" href="/m.svg">', 'tldr.tech')).toBeNull();
    expect(pickDeclaredIcon('<meta property="og:image" content="/banner.png">', 'tldr.tech')).toBe(
      'https://tldr.tech/banner.png',
    );
    // og:image must lose to any real icon.
    const both =
      '<meta property="og:image" content="/banner.png"><link rel="icon" href="/icon.png">';
    expect(pickDeclaredIcon(both, 'tldr.tech')).toBe('https://tldr.tech/icon.png');
  });

  it('returns null for empty or iconless HTML', () => {
    expect(pickDeclaredIcon('', 'tldr.tech')).toBeNull();
    expect(pickDeclaredIcon('<html><head><title>x</title></head></html>', 'tldr.tech')).toBeNull();
  });

  it('reads the real tldr.tech head — the domain that was 404ing in production', () => {
    const page = readFileSync(join(__dirname, 'fixtures', 'tldr-tech-head.html'), 'utf8');
    expect(pickDeclaredIcon(page, 'tldr.tech')).toBe('https://tldr.tech/apple-touch-icon-kf.png');
  });
});

describe('isCatalogDomain — the gate that keeps /logo from being a request proxy', () => {
  it('accepts a catalogued publication', () => {
    expect(isCatalogDomain('tldr.tech')).toBe(true);
    expect(isCatalogDomain('TLDR.TECH')).toBe(true);
    expect(isCatalogDomain('www.tldr.tech')).toBe(true);
  });

  it('refuses anything not in the catalog, including internal and cloud-metadata hosts', () => {
    for (const host of [
      'example.com',
      'attacker.test',
      '169.254.169.254',
      'metadata.google.internal',
      'postgres.railway.internal',
    ]) {
      expect(isCatalogDomain(host)).toBe(false);
    }
  });

  it('refuses an arbitrary subdomain of a catalogued publication', () => {
    // Exact-match, not a suffix test: a suffix test would open every subdomain of
    // every catalogued publisher, which is a far larger set than the curated one.
    expect(isCatalogDomain('evil.tldr.tech')).toBe(false);
  });

  it('never fetches for a non-catalog host', async () => {
    const fetchImpl = vi.fn();
    expect(
      await declaredIconFor('example.com', fetchImpl as unknown as typeof fetch, 500),
    ).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('declaredIconFor', () => {
  it('returns the declared icon for a catalogued publication', async () => {
    const fetchImpl = vi.fn(async () =>
      html('<link rel="apple-touch-icon" sizes="180x180" href="/apple.png">'),
    );
    expect(await declaredIconFor('tldr.tech', fetchImpl as unknown as typeof fetch, 500)).toBe(
      'https://tldr.tech/apple.png',
    );
  });

  it('returns null on a non-2xx, a non-HTML body, or a thrown fetch', async () => {
    const cases: (() => Promise<Response>)[] = [
      async () => notFound(),
      async () =>
        new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }),
      async () => {
        throw new Error('econnrefused');
      },
    ];
    for (const impl of cases) {
      expect(
        await declaredIconFor('tldr.tech', vi.fn(impl) as unknown as typeof fetch, 500),
      ).toBeNull();
    }
  });
});

describe('GET /logo — the declared-icon last resort', () => {
  async function buildApp(fetchImpl: typeof fetch) {
    app = Fastify();
    await app.register(logoRoutes({ fetchImpl }));
    return app;
  }

  // The route's resolved-logo cache is module-level and lives for a week, so it
  // survives `app.close()` and every test in this file. Each case below therefore
  // uses a **different** catalogued domain. This is not fussiness: written against
  // one shared domain, the "does not pay for a page fetch" case passed because the
  // previous test had already cached a hit — it asserted nothing at all.

  it('serves the publication’s own mark when both favicon services have nothing', async () => {
    // This is the TLDR case end to end: Google and DuckDuckGo both hold only a
    // 16px icon (rejected by the floor), the site declares a 180px apple-touch-icon.
    const fetchImpl = vi.fn(async (url: RequestInfo | URL) => {
      const href = String(url);
      if (href.includes('google.com') || href.includes('duckduckgo.com')) return notFound();
      if (href === 'https://tldr.tech/') {
        return html(
          '<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon-kf.png">',
        );
      }
      if (href === 'https://tldr.tech/apple-touch-icon-kf.png') return image(png(180));
      return notFound();
    });

    const server = await buildApp(fetchImpl as unknown as typeof fetch);
    const res = await server.inject({ method: 'GET', url: '/logo?domain=tldr.tech' });

    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('image');
    expect(fetchImpl.mock.calls.map((c) => String(c[0]))).toContain('https://tldr.tech/');
  });

  it('does not pay for a page fetch when a favicon service already answered', async () => {
    const fetchImpl = vi.fn(async (url: RequestInfo | URL) =>
      String(url).includes('google.com') ? image(png(128)) : notFound(),
    );
    const server = await buildApp(fetchImpl as unknown as typeof fetch);

    const res = await server.inject({ method: 'GET', url: '/logo?domain=stratechery.com' });
    expect(res.statusCode).toBe(200);
    // The assertion that matters, and the one the shared-domain version faked:
    // the page was never fetched, and Google was.
    const fetched = fetchImpl.mock.calls.map((c) => String(c[0]));
    expect(fetched).not.toContain('https://stratechery.com/');
    expect(fetched.some((u) => u.includes('google.com'))).toBe(true);
  });

  it('still 404s — and never fetches the page — for a host outside the catalog', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => notFound());
    const server = await buildApp(fetchImpl as unknown as typeof fetch);

    const res = await server.inject({ method: 'GET', url: '/logo?domain=not-in-catalog.example' });
    expect(res.statusCode).toBe(404);
    expect(fetchImpl.mock.calls.map((c) => String(c[0]))).not.toContain(
      'https://not-in-catalog.example/',
    );
  });

  it('applies the size floor to a declared icon like any other source', async () => {
    // A publisher declaring only a 16px icon must still fall back to the chip —
    // the last resort widens coverage, it does not lower the quality bar.
    const fetchImpl = vi.fn(async (url: RequestInfo | URL) => {
      const href = String(url);
      if (href === 'https://lynalden.com/') return html('<link rel="icon" href="/tiny.png">');
      if (href === 'https://lynalden.com/tiny.png') return image(png(16));
      return notFound();
    });
    const server = await buildApp(fetchImpl as unknown as typeof fetch);

    const res = await server.inject({ method: 'GET', url: '/logo?domain=lynalden.com' });
    expect(res.statusCode).toBe(404);
    // Prove the floor is what refused it, not a missing fetch.
    expect(fetchImpl.mock.calls.map((c) => String(c[0]))).toContain(
      'https://lynalden.com/tiny.png',
    );
  });
});

describe('publisher CDN allowlist parity', () => {
  it('matches the copy in routes/logo.ts and the one in the Python sweep', () => {
    // Three copies of one list. They had already diverged once — the API accepted
    // substackcdn.com while the sweep dropped it, so the sweep discarded exactly
    // the marks the API was willing to serve, for nine publications. This test is
    // the reason a fourth divergence cannot ship quietly.
    const repoRoot = join(__dirname, '..', '..', '..');
    const hostsIn = (source: string): string[] =>
      [...source.matchAll(/['"]([a-z0-9.-]+\.[a-z]{2,})['"]/g)].map((m) => m[1]!).sort();

    const routeSource = readFileSync(join(repoRoot, 'apps/api/src/routes/logo.ts'), 'utf8');
    const routeBlock = /PUBLISHER_CDN_HOSTS[^=]*=\s*new Set\(\[([^\]]*)\]\)/.exec(routeSource);
    expect(routeBlock, 'PUBLISHER_CDN_HOSTS not found in routes/logo.ts').not.toBeNull();

    const pySource = readFileSync(join(repoRoot, 'services/search/app/logo_resolve.py'), 'utf8');
    const pyBlock = /PUBLISHER_CDN_HOSTS\s*=\s*frozenset\(\{([^}]*)\}\)/.exec(pySource);
    expect(pyBlock, 'PUBLISHER_CDN_HOSTS not found in logo_resolve.py').not.toBeNull();

    const expected = [...PUBLISHER_CDN_HOSTS].sort();
    expect(expected.length).toBeGreaterThan(0);
    expect(hostsIn(routeBlock![1]!)).toEqual(expected);
    expect(hostsIn(pyBlock![1]!)).toEqual(expected);
  });
});
