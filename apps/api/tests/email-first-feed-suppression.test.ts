import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { pino } from 'pino';
import { createFakeSigner } from './helpers/test-server.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';
import { materializeSubscription } from '../src/services/newsletter-seed-service.js';
import { runFeedRefresh } from '../src/workers/feed-refresh-worker.js';

/**
 * Once a reader is receiving the publisher's own emailed edition, polling the
 * feed for them would seed a second, thinner copy of the same edition — the
 * duplicate this pass exists to prevent.
 *
 * Suppression is per-subscription, not per-sender, because one publication can
 * have one reader on PUBLISHER and another still on RSS. The second reader must
 * keep getting editions; a sender-wide skip would silently empty their inbox.
 */

const logger = pino({ level: 'silent' });
const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }];

const EDITION_1 = {
  title: 'Capital intensity',
  slug: 'capital',
  date: 'Wed, 10 Jun 2026 10:00:00 GMT',
};
const EDITION_NEW = {
  title: 'A newer edition',
  slug: 'newer',
  date: 'Thu, 02 Jul 2026 09:00:00 GMT',
};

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

describe('feed refresh stops once the publisher delivers by email', () => {
  let prisma: PrismaClient;
  let signer: ReturnType<typeof createFakeSigner>;
  const xmlRef = { current: feedXml([EDITION_1]) };
  const fetchImpl = vi.fn(
    async () =>
      new Response(xmlRef.current, {
        status: 200,
        headers: { 'content-type': 'application/rss+xml' },
      }),
  ) as unknown as typeof fetch;

  beforeAll(async () => {
    prisma = await setupTestDb();
    signer = createFakeSigner();
  });

  afterAll(async () => {
    await teardownTestDb();
  });

  beforeEach(async () => {
    xmlRef.current = feedXml([EDITION_1]);
    await prisma.userIssueEvent.deleteMany();
    await prisma.newsletterIssue.deleteMany();
    await prisma.subscription.deleteMany();
    await prisma.newsletterSender.deleteMany();
    await prisma.user.deleteMany();
  });

  async function subscribeUser(email: string): Promise<string> {
    const user = await prisma.user.create({
      data: { email, passwordHash: 'x' },
      select: { id: true },
    });
    await materializeSubscription({ prisma, signer, fetchImpl, dnsLookup: publicLookup }, user.id, {
      newsletterId: 'thediff.co',
      name: 'The Diff',
      domain: 'thediff.co',
    });
    return user.id;
  }

  async function setDeliverySource(userId: string, deliverySource: 'RSS' | 'PUBLISHER') {
    await prisma.subscription.updateMany({
      where: { userId },
      data: { deliverySource, deliverySourceInferred: false },
    });
  }

  function refresh(onIssueCreated?: (userId: string, issueId: string) => void) {
    return runFeedRefresh({
      prisma,
      logger,
      signer,
      fetchImpl,
      dnsLookup: publicLookup,
      ...(onIssueCreated ? { onIssueCreated } : {}),
    });
  }

  it('skips a sender whose only active reader is on PUBLISHER', async () => {
    const userId = await subscribeUser('reader@example.com');
    await setDeliverySource(userId, 'PUBLISHER');
    const before = await prisma.newsletterIssue.count();

    xmlRef.current = feedXml([EDITION_NEW, EDITION_1]);
    const result = await refresh();

    expect(result.senders).toBe(0);
    expect(result.created).toBe(0);
    // The decisive assertion: no second, thinner copy of the new edition.
    expect(await prisma.newsletterIssue.count()).toBe(before);
  });

  it('still refreshes for a reader on RSS when a co-subscriber is on PUBLISHER', async () => {
    const rssReader = await subscribeUser('rss@example.com');
    const emailReader = await subscribeUser('email@example.com');
    await setDeliverySource(rssReader, 'RSS');
    await setDeliverySource(emailReader, 'PUBLISHER');

    xmlRef.current = feedXml([EDITION_NEW, EDITION_1]);

    const notified: string[] = [];
    const result = await refresh((uid) => {
      notified.push(uid);
    });

    // A sender-wide skip here would silently empty the RSS reader's inbox.
    expect(result.senders).toBe(1);
    expect(result.created).toBe(1);

    // Only the reader who does not get it by email is told about it.
    expect(notified).toEqual([rssReader]);
  });

  it('does not advance lastIssueAt for the reader who never received it', async () => {
    const rssReader = await subscribeUser('rss@example.com');
    const emailReader = await subscribeUser('email@example.com');
    await setDeliverySource(rssReader, 'RSS');
    await setDeliverySource(emailReader, 'PUBLISHER');

    const before = await prisma.subscription.findFirstOrThrow({
      where: { userId: emailReader },
      select: { lastIssueAt: true },
    });

    xmlRef.current = feedXml([EDITION_NEW, EDITION_1]);
    await refresh();

    const after = await prisma.subscription.findFirstOrThrow({
      where: { userId: emailReader },
      select: { lastIssueAt: true },
    });
    // Claiming freshness on the strength of an edition they never received would
    // mask a publisher that has gone quiet.
    expect(after.lastIssueAt?.toISOString() ?? null).toBe(
      before.lastIssueAt?.toISOString() ?? null,
    );

    const rss = await prisma.subscription.findFirstOrThrow({
      where: { userId: rssReader },
      select: { lastIssueAt: true },
    });
    expect(rss.lastIssueAt?.toISOString()).toBe(new Date(EDITION_NEW.date).toISOString());
  });
});
