import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { createFakeSigner, createTestServer } from './helpers/test-server.js';

const unexpectedFetch: typeof fetch = async () => {
  throw new Error('unexpected page fetch');
};
let pageFetch: typeof fetch = unexpectedFetch;
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';

const SESSION_COOKIE = 'flimsi_session';

async function registerAndLogin(
  app: FastifyInstance,
  email: string,
): Promise<{ userId: string; cookie: string }> {
  const res = await app.inject({
    method: 'POST',
    url: '/auth/register',
    payload: { email, password: 'strong-pw-1234' },
  });
  if (res.statusCode !== 201) {
    throw new Error(`register failed for ${email}: ${res.statusCode} ${res.body}`);
  }
  const cookie = res.cookies.find((c) => c.name === SESSION_COOKIE)?.value;
  if (!cookie) throw new Error('no session cookie');
  const body = res.json() as { user: { id: string } };
  return { userId: body.user.id, cookie };
}

describe('clips routes', () => {
  let app: FastifyInstance;
  let prisma: PrismaClient;
  let signer: ReturnType<typeof createFakeSigner>;

  beforeAll(async () => {
    prisma = await setupTestDb();
    signer = createFakeSigner();
    app = await createTestServer({
      prisma,
      signer,
      // Each test swaps `pageFetch`; production uses the guarded fetch, which
      // never reads `globalThis.fetch`, so stubbing the global would reach the
      // real network.
      clipFetch: (input, init) => pageFetch(input, init),
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    await teardownTestDb();
  });

  beforeEach(async () => {
    signer.calls.length = 0;
    await prisma.userIssueEvent.deleteMany();
    await prisma.newsletterIssue.deleteMany();
    await prisma.subscription.deleteMany();
    await prisma.newsletterSender.deleteMany();
    await prisma.user.deleteMany();
  });

  describe('POST /clips', () => {
    it('rejects unauthenticated requests', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/clips',
        payload: {
          url: 'https://example.com/article',
          title: 'Example',
          html: '<p>hello</p>',
        },
      });
      expect(res.statusCode).toBe(401);
    });

    it('creates a web-clip issue, the per-user Web Clips sender, and uploads html to r2', async () => {
      const { userId, cookie } = await registerAndLogin(app, 'clipper@example.com');

      const res = await app.inject({
        method: 'POST',
        url: '/clips',
        cookies: { [SESSION_COOKIE]: cookie },
        payload: {
          url: 'https://www.nytimes.com/2026/05/25/example-article.html',
          title: 'A long-form NYT piece',
          html: '<article><h1>A long-form NYT piece</h1><p>Body copy that talks about the topic.</p></article>',
          author: 'Jane Reporter',
          publishedAt: '2026-05-25T10:00:00.000Z',
        },
      });

      expect(res.statusCode).toBe(201);
      const body = res.json() as { id: string; url: string; title: string; receivedAt: string };
      expect(body.url).toBe('https://www.nytimes.com/2026/05/25/example-article.html');
      expect(body.title).toBe('A long-form NYT piece');

      const issue = await prisma.newsletterIssue.findUnique({ where: { id: body.id } });
      expect(issue).not.toBeNull();
      expect(issue?.kind).toBe('WEB_CLIP');
      expect(issue?.sourceUrl).toBe('https://www.nytimes.com/2026/05/25/example-article.html');
      expect(issue?.author).toBe('Jane Reporter');
      expect(issue?.publishedAt?.toISOString()).toBe('2026-05-25T10:00:00.000Z');
      expect(issue?.snippet).toContain('Body copy');
      expect(issue?.htmlStorageKey).toBe(`clips/${userId}/${body.id}.html`);

      const sender = await prisma.newsletterSender.findUnique({
        where: { fromEmail: `web-clips+${userId}@web-clips.flimsi.local` },
      });
      expect(sender?.fromName).toBe('Web Clips');

      const subscription = await prisma.subscription.findUnique({
        where: { userId_senderId: { userId, senderId: sender!.id } },
      });
      expect(subscription?.status).toBe('ACTIVE');

      expect(signer.calls).toHaveLength(1);
      expect(signer.calls[0]!.key).toBe(`clips/${userId}/${body.id}.html`);
      expect(signer.calls[0]!.contentType).toBe('text/html; charset=utf-8');
      expect(signer.calls[0]!.body).toContain('<h1>A long-form NYT piece</h1>');
    });

    it('reuses the same Web Clips sender across multiple clips for the same user', async () => {
      const { userId, cookie } = await registerAndLogin(app, 'second@example.com');

      for (const i of [1, 2, 3]) {
        const r = await app.inject({
          method: 'POST',
          url: '/clips',
          cookies: { [SESSION_COOKIE]: cookie },
          payload: {
            url: `https://example.com/post-${i}`,
            title: `Post ${i}`,
            html: `<p>body ${i}</p>`,
          },
        });
        expect(r.statusCode).toBe(201);
      }

      const senders = await prisma.newsletterSender.findMany({
        where: { domain: 'web-clips.flimsi.local' },
      });
      expect(senders).toHaveLength(1);

      const issues = await prisma.newsletterIssue.count({
        where: { senderId: senders[0]!.id },
      });
      expect(issues).toBe(3);
      void userId;
    });

    it('rejects bodies above the html size limit', async () => {
      const { cookie } = await registerAndLogin(app, 'huge@example.com');
      const res = await app.inject({
        method: 'POST',
        url: '/clips',
        cookies: { [SESSION_COOKIE]: cookie },
        payload: {
          url: 'https://example.com',
          title: 'huge',
          html: 'x'.repeat(2_000_001),
        },
      });
      expect(res.statusCode).toBe(413);
    });
  });

  describe('POST /clips/by-url', () => {
    it('fetches the url, extracts <title>, and stores the html', async () => {
      const { userId, cookie } = await registerAndLogin(app, 'fetcher@example.com');

      const stubHtml =
        '<html><head><title>Fetched Title</title></head><body><p>Server-side clip body.</p></body></html>';
      const stubFetch: typeof fetch = async () =>
        new Response(stubHtml, {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });

      pageFetch = stubFetch;
      try {
        const res = await app.inject({
          method: 'POST',
          url: '/clips/by-url',
          cookies: { [SESSION_COOKIE]: cookie },
          payload: { url: 'https://example.com/article-to-fetch' },
        });
        expect(res.statusCode).toBe(201);
        const body = res.json() as { id: string; title: string; url: string };
        expect(body.title).toBe('Fetched Title');

        const issue = await prisma.newsletterIssue.findUnique({ where: { id: body.id } });
        expect(issue?.subject).toBe('Fetched Title');
        expect(issue?.sourceUrl).toBe('https://example.com/article-to-fetch');
        expect(issue?.kind).toBe('WEB_CLIP');
        expect(signer.calls[0]!.body).toContain('Server-side clip body');
        void userId;
      } finally {
        pageFetch = unexpectedFetch;
      }
    });

    it.each([
      ['loopback', 'http://127.0.0.1:8090/internal'],
      ['link-local metadata', 'http://169.254.169.254/latest/meta-data/'],
      ['private range', 'http://10.0.0.5/admin'],
      ['ipv6 loopback', 'http://[::1]/internal'],
    ])('refuses to fetch a %s address', async (_label, url) => {
      // `z.string().url()` accepts all of these, and the fetched body is stored
      // as the caller's clip and read back — so an unguarded fetch here was a
      // full-read SSRF for anyone who could register.
      const { cookie } = await registerAndLogin(app, `ssrf-${_label.replace(/\W/g, '')}@x.com`);
      let called = false;
      pageFetch = async () => {
        called = true;
        return new Response('<html><title>internal</title></html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        });
      };
      try {
        const before = await prisma.newsletterIssue.count();
        const res = await app.inject({
          method: 'POST',
          url: '/clips/by-url',
          cookies: { [SESSION_COOKIE]: cookie },
          payload: { url },
        });
        expect(res.statusCode).toBe(400);
        // Rejected before any request left the process, and nothing persisted.
        expect(called).toBe(false);
        expect(await prisma.newsletterIssue.count()).toBe(before);
      } finally {
        pageFetch = unexpectedFetch;
      }
    });

    it('returns the upstream status when the upstream fetch fails', async () => {
      const { cookie } = await registerAndLogin(app, 'failer@example.com');
      pageFetch = async () => new Response('not found', { status: 404 });
      try {
        const res = await app.inject({
          method: 'POST',
          url: '/clips/by-url',
          cookies: { [SESSION_COOKIE]: cookie },
          payload: { url: 'https://example.com/missing' },
        });
        expect(res.statusCode).toBe(404);
      } finally {
        pageFetch = unexpectedFetch;
      }
    });
  });
});
