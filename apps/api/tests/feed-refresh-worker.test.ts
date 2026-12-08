import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { pino } from 'pino';
import { createFakeSigner } from './helpers/test-server.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';
import { materializeSubscription } from '../src/services/newsletter-seed-service.js';
import { runFeedRefresh } from '../src/workers/feed-refresh-worker.js';

const logger = pino({ level: 'silent' });
const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }];

function feedXml(items: Array<{ title: string; slug: string; date: string }>): string {
  const body = items
    .map(
      (i) => `
    <item>
      <title>${i.title}</title>
      <link>https://thediff.co/p/${i.slug}</link>
      <guid>https://thediff.co/p/${i.slug}</guid>
      <pubDate>${i.date}</pubDate>
      <content:encoded><![CDATA[<p>A long readable essay: ${i.title}.</p>]]></content:encoded>
    </item>`,
    )
    .join('\n');
  return `<?xml version="1.0"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/">
  <channel><title>The Diff</title>${body}</channel>
</rss>`;
}

function feedFetch(xmlRef: { current: string }): typeof fetch {
  return vi.fn(async () => {
    return new Response(xmlRef.current, {
      status: 200,
      headers: { 'content-type': 'application/rss+xml' },
    });
  }) as unknown as typeof fetch;
}

const EDITION_1 = {
  title: 'Capital intensity is back',
  slug: 'capital',
  date: 'Wed, 10 Jun 2026 10:00:00 GMT',
};
const EDITION_2 = {
  title: 'Network effects, revisited',
  slug: 'network',
  date: 'Mon, 08 Jun 2026 10:00:00 GMT',
};
const EDITION_NEW = {
  title: 'The next morning edition',
  slug: 'morning',
  date: 'Thu, 02 Jul 2026 09:00:00 GMT',
};

describe('runFeedRefresh (subscribe → editions keep arriving)', () => {
  let prisma: PrismaClient;
  let signer: ReturnType<typeof createFakeSigner>;
  const xmlRef = { current: feedXml([EDITION_1, EDITION_2]) };
  const fetchImpl = feedFetch(xmlRef);

  beforeAll(async () => {
    prisma = await setupTestDb();
    signer = createFakeSigner();
  });

  afterAll(async () => {
    await teardownTestDb();
  });

  beforeEach(async () => {
    xmlRef.current = feedXml([EDITION_1, EDITION_2]);
    await prisma.userIssueEvent.deleteMany();
    await prisma.newsletterIssue.deleteMany();
    await prisma.subscription.deleteMany();
    await prisma.newsletterSender.deleteMany();
    await prisma.user.deleteMany();
  });

  async function subscribeUser(email: string): Promise<string> {
    const user = await prisma.user.create({
      data: {
        email,
        passwordHash: 'x',
      },
      select: { id: true },
    });
    await materializeSubscription({ prisma, signer, fetchImpl, dnsLookup: publicLookup }, user.id, {
      newsletterId: 'thediff.co',
      name: 'The Diff',
      domain: 'thediff.co',
    });
    return user.id;
  }

  it('delivers a newly published edition to subscribers and notifies them', async () => {
    const userId = await subscribeUser('reader@example.com');
    expect(await prisma.newsletterIssue.count()).toBe(2); // subscribe-time seed

    // The publisher ships a new edition after the subscribe.
    xmlRef.current = feedXml([EDITION_NEW, EDITION_1, EDITION_2]);

    const notified: Array<{ userId: string; issueId: string }> = [];
    const result = await runFeedRefresh({
      prisma,
      logger,
      signer,
      fetchImpl,
      dnsLookup: publicLookup,
      onIssueCreated: (uid, issueId) => {
        notified.push({ userId: uid, issueId });
      },
    });

    expect(result.senders).toBe(1);
    expect(result.created).toBe(1);
    const issues = await prisma.newsletterIssue.findMany({ orderBy: { receivedAt: 'desc' } });
    expect(issues).toHaveLength(3);
    expect(issues[0]?.subject).toBe('The next morning edition');

    expect(notified).toHaveLength(1);
    expect(notified[0]?.userId).toBe(userId);

    const sub = await prisma.subscription.findFirst({ where: { userId } });
    expect(sub?.lastIssueAt?.toISOString()).toBe(new Date(EDITION_NEW.date).toISOString());
  });

  it('fires onIssueStored once per edition, not once per subscriber', async () => {
    // Two readers on the same publication. An insight is a property of the
    // edition and costs a model call, so it must fire once — firing per
    // recipient would bill the same summary twice and scale with audience.
    await subscribeUser('reader-a@example.com');
    await subscribeUser('reader-b@example.com');
    xmlRef.current = feedXml([EDITION_NEW, EDITION_1, EDITION_2]);

    const stored: string[] = [];
    const notified: string[] = [];
    const result = await runFeedRefresh({
      prisma,
      logger,
      signer,
      fetchImpl,
      dnsLookup: publicLookup,
      onIssueStored: (issueId) => {
        stored.push(issueId);
      },
      onIssueCreated: (_uid, issueId) => {
        notified.push(issueId);
      },
    });

    expect(result.created).toBe(1);
    expect(stored).toHaveLength(1);
    // the per-recipient hook still fans out to both readers
    expect(notified).toHaveLength(2);

    const newest = await prisma.newsletterIssue.findFirst({
      orderBy: { receivedAt: 'desc' },
      select: { id: true, subject: true },
    });
    expect(newest?.subject).toBe('The next morning edition');
    expect(stored[0]).toBe(newest?.id);
  });

  it('a failing onIssueStored never sinks the refresh run', async () => {
    await subscribeUser('reader@example.com');
    xmlRef.current = feedXml([EDITION_NEW, EDITION_1, EDITION_2]);

    const result = await runFeedRefresh({
      prisma,
      logger,
      signer,
      fetchImpl,
      dnsLookup: publicLookup,
      onIssueStored: () => {
        throw new Error('redis is down');
      },
    });

    // The edition is still delivered — an insight is best-effort.
    expect(result.created).toBe(1);
    expect(await prisma.newsletterIssue.count()).toBe(3);
  });

  it('is idempotent: an unchanged feed creates nothing on re-run', async () => {
    await subscribeUser('reader@example.com');
    const first = await runFeedRefresh({
      prisma,
      logger,
      signer,
      fetchImpl,
      dnsLookup: publicLookup,
    });
    expect(first.created).toBe(0);
    expect(await prisma.newsletterIssue.count()).toBe(2);
  });

  it('skips senders whose subscribers all unsubscribed', async () => {
    await subscribeUser('reader@example.com');
    await prisma.subscription.updateMany({ data: { status: 'UNSUBSCRIBED' } });
    xmlRef.current = feedXml([EDITION_NEW, EDITION_1, EDITION_2]);

    const result = await runFeedRefresh({
      prisma,
      logger,
      signer,
      fetchImpl,
      dnsLookup: publicLookup,
    });
    expect(result.senders).toBe(0);
    expect(result.created).toBe(0);
    expect(await prisma.newsletterIssue.count()).toBe(2);
  });

  // The case that was actually shipping. An RSS-sourced subscription carries no
  // List-Unsubscribe header, so every tier of the cascade declines and it lands
  // on MANUAL_REQUIRED — which used to leave `status = ACTIVE`, and ACTIVE is
  // what this worker selects on. The user unsubscribed and kept getting a new
  // edition every six hours. The cascade now parks these at PAUSED.
  it('skips senders whose subscribers are PAUSED (unsubscribed, publisher never confirmed)', async () => {
    await subscribeUser('reader@example.com');
    await prisma.subscription.updateMany({ data: { status: 'PAUSED' } });
    xmlRef.current = feedXml([EDITION_NEW, EDITION_1, EDITION_2]);

    const result = await runFeedRefresh({
      prisma,
      logger,
      signer,
      fetchImpl,
      dnsLookup: publicLookup,
    });
    expect(result.senders).toBe(0);
    expect(result.created).toBe(0);
    expect(await prisma.newsletterIssue.count()).toBe(2);
  });
});
