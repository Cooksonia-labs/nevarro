import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { logoRoutes, publisherLogoState } from '../src/routes/logo.js';

/**
 * `search_newsletter_logo` is the only table the API borrows from another
 * service, and the lookup used to be wrapped in a bare `catch { return null }`.
 *
 * That made two very different worlds identical from outside: "this publication
 * has no stored logo" and "the search service has never created its table in
 * this database, so **every** stored publisher mark is being dropped". Diagnosing
 * the second cost a production log dive, because nothing anywhere said it.
 *
 * These tests pin the signal, not the fallback. The fallback (serve favicons
 * anyway, never fail the request) was always right and must stay.
 */

let app: FastifyInstance | null = null;

afterEach(async () => {
  if (app) {
    await app.close();
    app = null;
  }
});

beforeEach(() => {
  publisherLogoState.status = 'unknown';
});

function png(width: number): Buffer {
  const buf = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.write('IHDR', 12, 'latin1');
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(width, 20);
  return buf;
}

const image = (bytes: Buffer) =>
  new Response(new Uint8Array(bytes), { status: 200, headers: { 'content-type': 'image/png' } });
const notFound = () => new Response('missing', { status: 404 });

/** A Prisma double whose raw query fails the way a missing relation does. */
function prismaThatThrows(error: unknown) {
  return {
    $queryRaw: vi.fn(async () => {
      throw error;
    }),
  } as never;
}

function undefinedTable() {
  return Object.assign(new Error('relation "search_newsletter_logo" does not exist'), {
    code: '42P01',
  });
}

async function buildApp(prisma: never, fetchImpl: typeof fetch) {
  app = Fastify({ logger: false });
  const warn = vi.fn();
  // Fastify's logger is not writable, so stand in for the one field we use.
  Object.defineProperty(app, 'log', {
    value: { ...app.log, warn },
    configurable: true,
  });
  await app.register(logoRoutes({ prisma, fetchImpl }));
  return { server: app, warn };
}

describe('publisher logo table diagnostics', () => {
  it('warns once — not once per request — when the table is missing', async () => {
    const fetchImpl = vi.fn(async (url: RequestInfo | URL) =>
      String(url).includes('google.com') ? image(png(128)) : notFound(),
    );
    const { server, warn } = await buildApp(
      prismaThatThrows(undefinedTable()),
      fetchImpl as unknown as typeof fetch,
    );

    for (const domain of ['aaa-one.example', 'aaa-two.example', 'aaa-three.example']) {
      const res = await server.inject({ method: 'GET', url: `/logo?domain=${domain}` });
      // The fallback still works: a missing table is not a failed request.
      expect(res.statusCode).toBe(200);
    }

    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toMatch(
      /search_newsletter_logo is not in this database/,
    );
    expect(publisherLogoState.status).toBe('missing');
  });

  it('distinguishes a missing table from any other query failure', async () => {
    const fetchImpl = vi.fn(async (url: RequestInfo | URL) =>
      String(url).includes('google.com') ? image(png(128)) : notFound(),
    );
    const { server, warn } = await buildApp(
      prismaThatThrows(Object.assign(new Error('connection terminated'), { code: '57P01' })),
      fetchImpl as unknown as typeof fetch,
    );

    await server.inject({ method: 'GET', url: '/logo?domain=bbb-one.example' });

    expect(publisherLogoState.status).toBe('error');
    expect(String(warn.mock.calls[0]![0])).toMatch(/57P01/);
    expect(String(warn.mock.calls[0]![0])).not.toMatch(/not in this database/);
  });

  it('records "ok" and stays quiet when the table answers', async () => {
    const fetchImpl = vi.fn(async (url: RequestInfo | URL) =>
      String(url).includes('google.com') ? image(png(128)) : notFound(),
    );
    const prisma = { $queryRaw: vi.fn(async () => []) } as never;
    const { server, warn } = await buildApp(prisma, fetchImpl as unknown as typeof fetch);

    await server.inject({ method: 'GET', url: '/logo?domain=ccc-one.example' });

    expect(warn).not.toHaveBeenCalled();
    expect(publisherLogoState.status).toBe('ok');
  });
});
