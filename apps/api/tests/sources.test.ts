import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { createFakeSigner, createTestServer } from './helpers/test-server.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';
import {
  getSourceByDomain,
  listSources,
  normalizeDomain,
  recordResolvedFeed,
  upsertSource,
} from '../src/services/sources/source-service.js';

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

describe('normalizeDomain', () => {
  it('reduces real-world inputs to the bare registrable host', () => {
    expect(normalizeDomain('https://www.Stratechery.com/path?q=1')).toBe('stratechery.com');
    expect(normalizeDomain('  THEDIFF.CO  ')).toBe('thediff.co');
    expect(normalizeDomain('http://user@mail.example.co.uk:8080/feed')).toBe('mail.example.co.uk');
    expect(normalizeDomain('example.com.')).toBe('example.com');
  });

  it('rejects anything that is not a dotted host', () => {
    expect(normalizeDomain('localhost')).toBe('');
    expect(normalizeDomain('not a domain')).toBe('');
    expect(normalizeDomain('')).toBe('');
  });
});

describe('source registry', () => {
  let prisma: PrismaClient;

  beforeAll(async () => {
    prisma = await setupTestDb();
  });

  afterAll(async () => {
    await teardownTestDb();
  });

  beforeEach(async () => {
    await prisma.subscription.deleteMany();
    await prisma.newsletterSource.deleteMany();
  });

  it('is idempotent by domain and normalizes the key', async () => {
    const first = await upsertSource(
      { prisma },
      { domain: 'https://www.Stratechery.com/', name: 'Stratechery' },
    );
    const second = await upsertSource(
      { prisma },
      { domain: 'stratechery.com', name: 'Stratechery' },
    );

    expect(second.id).toBe(first.id);
    expect(second.domain).toBe('stratechery.com');
    expect(await prisma.newsletterSource.count()).toBe(1);
  });

  it('enriches on re-upsert without erasing facts an earlier call discovered', async () => {
    await upsertSource(
      { prisma },
      { domain: 'thediff.co', name: 'The Diff', rssUrl: 'https://thediff.co/custom/feed.xml' },
    );
    // A later caller knows the description but nothing about the feed.
    const updated = await upsertSource(
      { prisma },
      { domain: 'thediff.co', name: 'The Diff', description: 'Finance and tech' },
    );

    expect(updated.description).toBe('Finance and tech');
    expect(updated.rssUrl).toBe('https://thediff.co/custom/feed.xml');
  });

  it('defaults to UNVERIFIED and keeps an explicit status', async () => {
    const fresh = await upsertSource({ prisma }, { domain: 'a.example.com', name: 'A' });
    expect(fresh.status).toBe('UNVERIFIED');
    expect(fresh.apiAvailable).toBe(false);

    const promoted = await upsertSource(
      { prisma },
      { domain: 'a.example.com', name: 'A', status: 'ACTIVE' },
    );
    expect(promoted.status).toBe('ACTIVE');
  });

  it('records the resolved feed URL and stamps the check time', async () => {
    const source = await upsertSource({ prisma }, { domain: 'thediff.co', name: 'The Diff' });
    expect(source.rssUrl).toBeNull();

    await recordResolvedFeed({ prisma }, source.id, 'https://thediff.co/feed');

    const after = await getSourceByDomain({ prisma }, 'thediff.co');
    expect(after?.rssUrl).toBe('https://thediff.co/feed');
    // `feedCheckedAt` is operational, deliberately not on the client DTO.
    const row = await prisma.newsletterSource.findUnique({
      where: { domain: 'thediff.co' },
      select: { feedCheckedAt: true },
    });
    expect(row?.feedCheckedAt).toBeInstanceOf(Date);
  });

  it('stamps the check time even when no feed was found, without clearing a known URL', async () => {
    const source = await upsertSource(
      { prisma },
      { domain: 'thediff.co', name: 'The Diff', rssUrl: 'https://thediff.co/feed' },
    );
    await recordResolvedFeed({ prisma }, source.id, null);

    const after = await getSourceByDomain({ prisma }, 'thediff.co');
    expect(after?.rssUrl).toBe('https://thediff.co/feed');
  });

  it('pages with a stable cursor and never repeats or drops a row', async () => {
    for (const n of ['alpha', 'bravo', 'charlie', 'delta', 'echo']) {
      await upsertSource({ prisma }, { domain: `${n}.example.com`, name: n });
    }

    const first = await listSources({ prisma }, { limit: 2 });
    expect(first.items.map((s) => s.name)).toEqual(['alpha', 'bravo']);
    expect(first.nextCursor).not.toBeNull();

    const second = await listSources({ prisma }, { limit: 2, cursor: first.nextCursor! });
    expect(second.items.map((s) => s.name)).toEqual(['charlie', 'delta']);

    const third = await listSources({ prisma }, { limit: 2, cursor: second.nextCursor! });
    expect(third.items.map((s) => s.name)).toEqual(['echo']);
    expect(third.nextCursor).toBeNull();
  });

  it('filters by query and category, and hides BLOCKED sources', async () => {
    await upsertSource(
      { prisma },
      {
        domain: 'thediff.co',
        name: 'The Diff',
        category: 'finance',
        description: 'capital markets',
      },
    );
    await upsertSource(
      { prisma },
      { domain: 'avweek.com', name: 'Aviation Week', category: 'aerospace' },
    );
    await upsertSource(
      { prisma },
      { domain: 'spam.example.com', name: 'Diff Spam', status: 'BLOCKED' },
    );

    const byName = await listSources({ prisma }, { q: 'diff' });
    expect(byName.items.map((s) => s.domain)).toEqual(['thediff.co']);

    const byDescription = await listSources({ prisma }, { q: 'capital markets' });
    expect(byDescription.items.map((s) => s.domain)).toEqual(['thediff.co']);

    const byCategory = await listSources({ prisma }, { category: 'aerospace' });
    expect(byCategory.items.map((s) => s.domain)).toEqual(['avweek.com']);
  });
});

describe('GET /sources', () => {
  let app: FastifyInstance;
  let prisma: PrismaClient;

  beforeAll(async () => {
    prisma = await setupTestDb();
    app = await createTestServer({ prisma, signer: createFakeSigner() });
  });

  afterAll(async () => {
    await app.close();
    await teardownTestDb();
  });

  beforeEach(async () => {
    await prisma.subscription.deleteMany();
    await prisma.newsletterSource.deleteMany();
    await prisma.newsletterSender.deleteMany();
    await prisma.user.deleteMany();
  });

  it('requires a session', async () => {
    const res = await app.inject({ method: 'GET', url: '/sources' });
    expect(res.statusCode).toBe(401);
  });

  it('lists sources and marks the caller’s own subscriptions', async () => {
    const { userId, cookie } = await registerAndLogin(app, 'sources-a@example.com');
    const other = await registerAndLogin(app, 'sources-b@example.com');

    const subscribed = await upsertSource({ prisma }, { domain: 'thediff.co', name: 'The Diff' });
    await upsertSource({ prisma }, { domain: 'avweek.com', name: 'Aviation Week' });

    const sender = await prisma.newsletterSender.create({
      data: { fromEmail: 'news@thediff.co', fromName: 'The Diff', domain: 'thediff.co' },
    });
    await prisma.subscription.create({
      data: { userId, senderId: sender.id, sourceId: subscribed.id },
    });

    const mine = await app.inject({
      method: 'GET',
      url: '/sources',
      cookies: { [SESSION_COOKIE]: cookie },
    });
    expect(mine.statusCode).toBe(200);
    const body = mine.json() as { items: { domain: string; subscribed: boolean }[] };
    expect(body.items).toHaveLength(2);
    expect(body.items.find((s) => s.domain === 'thediff.co')?.subscribed).toBe(true);
    expect(body.items.find((s) => s.domain === 'avweek.com')?.subscribed).toBe(false);

    // Another user's subscription state must never bleed across accounts.
    const theirs = await app.inject({
      method: 'GET',
      url: '/sources',
      cookies: { [SESSION_COOKIE]: other.cookie },
    });
    const theirBody = theirs.json() as { items: { domain: string; subscribed: boolean }[] };
    expect(theirBody.items.every((s) => s.subscribed === false)).toBe(true);
  });

  it('marks a source subscribed via its sender, with no sourceId on the row', async () => {
    // `Subscription.sourceId` is only set when the subscription came through the
    // registry. Subscribing from the "For you" board writes a sender-only row,
    // and matching on `sourceId` alone reported that as un-subscribed — offering
    // a Subscribe button for a publication already in the reader's inbox.
    const { userId, cookie } = await registerAndLogin(app, 'sources-sender@example.com');

    const sender = await prisma.newsletterSender.create({
      data: { fromEmail: 'news@thediff.co', fromName: 'The Diff', domain: 'thediff.co' },
    });
    await upsertSource({ prisma }, { domain: 'thediff.co', name: 'The Diff', senderId: sender.id });
    await prisma.subscription.create({ data: { userId, senderId: sender.id } });

    const res = await app.inject({
      method: 'GET',
      url: '/sources',
      cookies: { [SESSION_COOKIE]: cookie },
    });
    const body = res.json() as { items: { domain: string; subscribed: boolean }[] };
    expect(body.items.find((s) => s.domain === 'thediff.co')?.subscribed).toBe(true);
  });

  it('leaves out what the caller follows when asked, by either route', async () => {
    const { userId, cookie } = await registerAndLogin(app, 'sources-excl@example.com');

    const viaRegistry = await upsertSource({ prisma }, { domain: 'thediff.co', name: 'The Diff' });
    const senderOnly = await prisma.newsletterSender.create({
      data: { fromEmail: 'n@stratechery.com', fromName: 'Stratechery', domain: 'stratechery.com' },
    });
    await upsertSource(
      { prisma },
      { domain: 'stratechery.com', name: 'Stratechery', senderId: senderOnly.id },
    );
    await upsertSource({ prisma }, { domain: 'avweek.com', name: 'Aviation Week' });

    const registrySender = await prisma.newsletterSender.create({
      data: { fromEmail: 'news@thediff.co', fromName: 'The Diff', domain: 'thediff.co' },
    });
    await prisma.subscription.create({
      data: { userId, senderId: registrySender.id, sourceId: viaRegistry.id },
    });
    await prisma.subscription.create({ data: { userId, senderId: senderOnly.id } });

    const res = await app.inject({
      method: 'GET',
      url: '/sources?excludeSubscribed=true',
      cookies: { [SESSION_COOKIE]: cookie },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { items: { domain: string }[] };
    expect(body.items.map((s) => s.domain)).toEqual(['avweek.com']);
  });

  it('keeps subscribed sources when the flag is absent or explicitly off', async () => {
    // `excludeSubscribed=false` must mean *off*. Parsed with `z.coerce.boolean()`
    // the string "false" is truthy, so the opt-out would silently opt in.
    const { userId, cookie } = await registerAndLogin(app, 'sources-flag@example.com');
    const source = await upsertSource({ prisma }, { domain: 'thediff.co', name: 'The Diff' });
    const sender = await prisma.newsletterSender.create({
      data: { fromEmail: 'news@thediff.co', fromName: 'The Diff', domain: 'thediff.co' },
    });
    await prisma.subscription.create({
      data: { userId, senderId: sender.id, sourceId: source.id },
    });

    for (const url of [
      '/sources',
      '/sources?excludeSubscribed=false',
      '/sources?excludeSubscribed=0',
    ]) {
      const res = await app.inject({ method: 'GET', url, cookies: { [SESSION_COOKIE]: cookie } });
      const body = res.json() as { items: { domain: string }[] };
      expect(
        body.items.map((s) => s.domain),
        url,
      ).toEqual(['thediff.co']);
    }
  });

  it('does not exclude on another account’s subscriptions', async () => {
    const { userId } = await registerAndLogin(app, 'sources-mine@example.com');
    const other = await registerAndLogin(app, 'sources-theirs@example.com');
    const source = await upsertSource({ prisma }, { domain: 'thediff.co', name: 'The Diff' });
    const sender = await prisma.newsletterSender.create({
      data: { fromEmail: 'news@thediff.co', fromName: 'The Diff', domain: 'thediff.co' },
    });
    await prisma.subscription.create({
      data: { userId, senderId: sender.id, sourceId: source.id },
    });

    const res = await app.inject({
      method: 'GET',
      url: '/sources?excludeSubscribed=true',
      cookies: { [SESSION_COOKIE]: other.cookie },
    });
    const body = res.json() as { items: { domain: string }[] };
    expect(body.items.map((s) => s.domain)).toEqual(['thediff.co']);
  });

  it('404s an unknown source id rather than leaking existence', async () => {
    const { cookie } = await registerAndLogin(app, 'sources-c@example.com');
    const res = await app.inject({
      method: 'GET',
      url: '/sources/does-not-exist',
      cookies: { [SESSION_COOKIE]: cookie },
    });
    expect(res.statusCode).toBe(404);
  });

  it('rejects an out-of-range limit', async () => {
    const { cookie } = await registerAndLogin(app, 'sources-d@example.com');
    const res = await app.inject({
      method: 'GET',
      url: '/sources?limit=500',
      cookies: { [SESSION_COOKIE]: cookie },
    });
    expect(res.statusCode).toBe(400);
  });
});

describe('subscribe — feed URL persistence', () => {
  let app: FastifyInstance;
  let prisma: PrismaClient;

  const FEED_XML = `<?xml version="1.0"?>
<rss version="2.0"><channel><title>Feed</title>
<item><title>One</title><link>https://feeds.example.com/p/1</link>
<guid>https://feeds.example.com/p/1</guid>
<pubDate>Wed, 10 Jun 2026 10:00:00 GMT</pubDate>
<description>Body</description></item>
</channel></rss>`;

  /** Only the non-conventional path serves a feed — the default guesses 404. */
  const pickyFetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.endsWith('/atom.xml')) {
      return new Response(FEED_XML, {
        status: 200,
        headers: { 'content-type': 'application/rss+xml' },
      });
    }
    return new Response('', { status: 404 });
  }) as unknown as typeof fetch;

  beforeAll(async () => {
    prisma = await setupTestDb();
    app = await createTestServer({
      prisma,
      signer: createFakeSigner(),
      seedFetch: pickyFetch,
      seedDnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
    });
  });

  afterAll(async () => {
    await app.close();
    await teardownTestDb();
  });

  it('persists the feed URL that actually parsed', async () => {
    const { cookie } = await registerAndLogin(app, 'materialize-feed@example.com');
    const res = await app.inject({
      method: 'POST',
      url: '/subscriptions/subscribe',
      cookies: { [SESSION_COOKIE]: cookie },
      payload: {
        newsletterId: 'feeds.example.com',
        name: 'Picky Feed',
        domain: 'feeds.example.com',
        feedUrl: 'https://feeds.example.com/atom.xml',
      },
    });

    expect(res.statusCode).toBe(201);
    const body = res.json() as { issuesSeeded: number };
    expect(body.issuesSeeded).toBe(1);

    // The provisioned response describes the subscription, not the seed's
    // internals, so the resolved feed is read where it is actually needed: on the
    // source row, which is what the 6h poller reads instead of re-guessing
    // conventional paths. That is the persistence this test is named for.
    const source = await prisma.newsletterSource.findFirstOrThrow({
      where: { domain: 'feeds.example.com' },
      select: { rssUrl: true },
    });
    expect(source.rssUrl).toBe('https://feeds.example.com/atom.xml');
  });
});
