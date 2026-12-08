import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { pino } from 'pino';
import { createFakeSigner, createTestServer } from './helpers/test-server.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';
import { runFeedRefresh } from '../src/workers/feed-refresh-worker.js';

/**
 * Once the publisher mails a reader directly, that reader stops being shown the
 * RSS copy of the same publication.
 *
 * The two copies are separate rows under separate senders — the RSS copy under
 * the synthetic `feed+<slug>@discovered.flimsi.local` sender, the emailed copy
 * under the publisher's real domain — so they cannot be merged without breaking
 * the sealed box in one direction or the other. Suppression is therefore
 * per-reader, at the read layer.
 *
 * The load-bearing case in this file is the **second** one: a co-subscriber who
 * is still on RSS must keep seeing the feed copy. A suppression that leaked
 * across readers would empty their inbox.
 */

const SESSION_COOKIE = 'flimsi_session';
const logger = pino({ level: 'silent' });
const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }];

describe('publisher delivery supersedes the RSS copy, per reader', () => {
  let app: FastifyInstance;
  let prisma: PrismaClient;
  let signer: ReturnType<typeof createFakeSigner>;
  let sourceId: string;
  let discoverySenderId: string;
  let realSenderId: string;
  let alice: { userId: string; cookie: string };
  let bob: { userId: string; cookie: string };

  async function register(email: string) {
    const res = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email, password: 'strong-pw-1234' },
    });
    return {
      userId: res.json().user.id,
      cookie: res.cookies.find((c) => c.name === SESSION_COOKIE)!.value,
    };
  }

  async function subjectsFor(cookie: string): Promise<string[]> {
    const res = await app.inject({
      method: 'GET',
      url: '/issues',
      cookies: { [SESSION_COOKIE]: cookie },
    });
    expect(res.statusCode).toBe(200);
    return (res.json() as { items: Array<{ subject: string }> }).items.map((i) => i.subject);
  }

  beforeAll(async () => {
    prisma = await setupTestDb();
    signer = createFakeSigner();
    app = await createTestServer({ prisma, signer });
  });

  afterAll(async () => {
    await app.close();
    await teardownTestDb();
  });

  beforeEach(async () => {
    await prisma.userIssueEvent.deleteMany();
    await prisma.newsletterIssue.deleteMany();
    await prisma.subscription.deleteMany();
    await prisma.newsletterSender.deleteMany();
    await prisma.newsletterSource.deleteMany();
    await prisma.user.deleteMany();

    alice = await register('alice@example.com');
    bob = await register('bob@example.com');

    sourceId = (
      await prisma.newsletterSource.create({
        data: { domain: 'thediff.co', name: 'The Diff' },
      })
    ).id;

    discoverySenderId = (
      await prisma.newsletterSender.create({
        data: {
          fromEmail: 'feed+thediff@discovered.flimsi.local',
          fromName: 'The Diff',
          domain: 'thediff.co',
        },
      })
    ).id;

    realSenderId = (
      await prisma.newsletterSender.create({
        data: { fromEmail: 'hello@thediff.co', fromName: 'The Diff', domain: 'thediff.co' },
      })
    ).id;

    // Seeded before the publisher started mailing — the reader's back catalogue.
    await prisma.newsletterIssue.create({
      data: {
        senderId: discoverySenderId,
        subject: 'Back catalogue',
        htmlStorageKey: 'issues/back/sanitized.html',
        receivedAt: new Date('2026-07-01T10:00:00Z'),
      },
    });
    // Arrived after the flip — a duplicate of what the publisher now emails.
    await prisma.newsletterIssue.create({
      data: {
        senderId: discoverySenderId,
        subject: 'RSS copy',
        htmlStorageKey: 'issues/rss/sanitized.html',
        receivedAt: new Date('2026-08-01T10:00:00Z'),
      },
    });
    await prisma.newsletterIssue.create({
      data: {
        senderId: realSenderId,
        subject: 'Emailed copy',
        htmlStorageKey: 'issues/email/sanitized.html',
        receivedAt: new Date('2026-08-01T11:00:00Z'),
      },
    });
  });

  async function sub(
    userId: string,
    senderId: string,
    deliverySource: 'RSS' | 'PUBLISHER' | 'UNKNOWN',
    withSource = true,
  ) {
    return prisma.subscription.create({
      data: {
        userId,
        senderId,
        status: 'ACTIVE',
        deliverySource,
        // The cutoff: when publisher delivery became true. Feed editions from
        // before it are back catalogue and must survive.
        ...(deliverySource === 'PUBLISHER'
          ? { provisionUpdatedAt: new Date('2026-08-01T09:00:00Z') }
          : {}),
        ...(withSource ? { sourceId } : {}),
      },
    });
  }

  /** A second emailed edition — what makes the publisher route *proven*. */
  async function secondEmailedEdition() {
    return prisma.newsletterIssue.create({
      data: {
        senderId: realSenderId,
        subject: 'Emailed copy 2',
        htmlStorageKey: 'issues/email2/sanitized.html',
        receivedAt: new Date('2026-08-02T11:00:00Z'),
      },
    });
  }

  describe('once the publisher route is proven, the back catalogue goes too', () => {
    it('keeps the back catalogue at one delivered edition', async () => {
      await sub(alice.userId, discoverySenderId, 'RSS');
      await sub(alice.userId, realSenderId, 'PUBLISHER');

      // One emailed edition only. This is the `inbox 8 -> 1` guard, and it must
      // hold: a single delivery can be a welcome mail or a fluke.
      const subjects = await subjectsFor(alice.cookie);
      expect(subjects).toContain('Back catalogue');
      expect(subjects).not.toContain('RSS copy');
      expect(subjects).toContain('Emailed copy');
    });

    it('drops the back catalogue at two', async () => {
      await secondEmailedEdition();
      await sub(alice.userId, discoverySenderId, 'RSS');
      await sub(alice.userId, realSenderId, 'PUBLISHER');

      const subjects = await subjectsFor(alice.cookie);
      // Every feed excerpt is now redundant — the reader has the real thing.
      expect(subjects).not.toContain('Back catalogue');
      expect(subjects).not.toContain('RSS copy');
      // And keeps both emailed editions.
      expect(subjects).toContain('Emailed copy');
      expect(subjects).toContain('Emailed copy 2');
    });

    it('still leaves a co-subscriber on RSS alone', async () => {
      await secondEmailedEdition();
      await sub(alice.userId, discoverySenderId, 'RSS');
      await sub(alice.userId, realSenderId, 'PUBLISHER');
      // Bob never got the publisher route. Two of Alice's editions prove
      // nothing about Bob, and suppression is per reader.
      await sub(bob.userId, discoverySenderId, 'RSS');

      const bobSubjects = await subjectsFor(bob.cookie);
      expect(bobSubjects).toContain('Back catalogue');
      expect(bobSubjects).toContain('RSS copy');
    });

    it('proves nothing without a catalog source to link the two rows', async () => {
      await secondEmailedEdition();
      await sub(alice.userId, discoverySenderId, 'RSS');
      // No sourceId: nothing says these two senders are one publication.
      await sub(alice.userId, realSenderId, 'PUBLISHER', false);

      const subjects = await subjectsFor(alice.cookie);
      expect(subjects).toContain('Back catalogue');
      expect(subjects).toContain('RSS copy');
    });
  });

  it('hides the RSS copy from a reader the publisher now mails directly', async () => {
    await sub(alice.userId, discoverySenderId, 'RSS');
    await sub(alice.userId, realSenderId, 'PUBLISHER');

    const subjects = await subjectsFor(alice.cookie);
    expect(subjects).toContain('Emailed copy');
    expect(subjects).not.toContain('RSS copy');
  });

  it('KEEPS THE BACK CATALOGUE: only editions after the flip are suppressed', async () => {
    // The feed editions seeded at subscribe time are the only thing in the inbox
    // until the publisher's first email lands. Hiding them the moment delivery
    // flips is the `inbox 8 → 1` regression, and it is why suppression carries a
    // cutoff rather than dropping the sender outright.
    await sub(alice.userId, discoverySenderId, 'RSS');
    await sub(alice.userId, realSenderId, 'PUBLISHER');

    const subjects = await subjectsFor(alice.cookie);
    expect(subjects).toContain('Back catalogue');
    expect(subjects).not.toContain('RSS copy');
  });

  it('suppresses nothing when the publisher subscription has no cutoff', async () => {
    // Without `provisionUpdatedAt` we cannot tell a duplicate from back
    // catalogue, so nothing is hidden.
    await sub(alice.userId, discoverySenderId, 'RSS');
    await prisma.subscription.create({
      data: {
        userId: alice.userId,
        senderId: realSenderId,
        status: 'ACTIVE',
        deliverySource: 'PUBLISHER',
        sourceId,
      },
    });

    expect(await subjectsFor(alice.cookie)).toContain('RSS copy');
  });

  it('PER READER: a co-subscriber still on RSS keeps seeing the feed copy', async () => {
    await sub(alice.userId, discoverySenderId, 'RSS');
    await sub(alice.userId, realSenderId, 'PUBLISHER');
    await sub(bob.userId, discoverySenderId, 'RSS');

    // Alice's promotion must not empty Bob's inbox.
    expect(await subjectsFor(bob.cookie)).toContain('RSS copy');
    expect(await subjectsFor(alice.cookie)).not.toContain('RSS copy');
  });

  it('suppresses nothing while the reader has no publisher delivery', async () => {
    await sub(alice.userId, discoverySenderId, 'RSS');

    expect(await subjectsFor(alice.cookie)).toContain('RSS copy');
  });

  it('suppresses nothing when the publisher subscription has no catalog source', async () => {
    // Without a `sourceId` the two rows cannot be shown to be the same
    // publication. Showing a duplicate is the safer failure than hiding an
    // edition, so this deliberately does not guess.
    await sub(alice.userId, discoverySenderId, 'RSS');
    await sub(alice.userId, realSenderId, 'PUBLISHER', false);

    expect(await subjectsFor(alice.cookie)).toContain('RSS copy');
  });

  it('does not stop the feed for a reader still on RSS, but does for the other', async () => {
    await sub(alice.userId, discoverySenderId, 'RSS');
    await sub(alice.userId, realSenderId, 'PUBLISHER');
    await sub(bob.userId, discoverySenderId, 'RSS');

    const xml = `<?xml version="1.0"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/">
  <channel><title>The Diff</title>
    <item><title>Brand new edition</title><link>https://thediff.co/p/new</link>
      <guid>https://thediff.co/p/new</guid>
      <pubDate>Thu, 02 Jul 2026 09:00:00 GMT</pubDate>
      <content:encoded><![CDATA[<p>A long readable essay.</p>]]></content:encoded>
    </item>
  </channel>
</rss>`;
    const fetchImpl = vi.fn(
      async () =>
        new Response(xml, { status: 200, headers: { 'content-type': 'application/rss+xml' } }),
    ) as unknown as typeof fetch;

    const notified: string[] = [];
    await runFeedRefresh({
      prisma,
      logger,
      signer,
      fetchImpl,
      dnsLookup: publicLookup,
      onIssueCreated: (uid) => {
        notified.push(uid);
      },
    });

    // Bob is still on the feed; Alice gets this publication by email already.
    expect(notified).toEqual([bob.userId]);

    const aliceRss = await prisma.subscription.findFirstOrThrow({
      where: { userId: alice.userId, senderId: discoverySenderId },
      select: { lastIssueAt: true },
    });
    expect(aliceRss.lastIssueAt).toBeNull();

    const bobRss = await prisma.subscription.findFirstOrThrow({
      where: { userId: bob.userId, senderId: discoverySenderId },
      select: { lastIssueAt: true },
    });
    expect(bobRss.lastIssueAt).not.toBeNull();
  });
});
