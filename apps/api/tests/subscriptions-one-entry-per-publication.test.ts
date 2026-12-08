import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';
import { upsertSource } from '../src/services/sources/source-service.js';
import {
  getCancelCandidates,
  listSubscriptionsWithCost,
} from '../src/services/subscriptions-service.js';
import { unsubscribeUserFromSource } from '../src/services/subscriptions/subscription-manager.js';

/**
 * A reader follows a *publication*, not a sending identity.
 *
 * Since alias delivery started adding a second subscription rather than moving
 * the existing one, a reader who subscribed by domain and later received email
 * holds two rows for one publication — the synthetic feed sender and the sender
 * the publisher actually mails from. Both are correct and both are load bearing
 * (the feed editions hang off one, the mailed ones off the other), but the
 * subscriptions list is a list of things the reader chose to follow, and showing
 * a publication twice reads as a bug.
 *
 * The merge is on `sourceId` — the catalogue key both rows share. It is never
 * derived from the `From:` domain: `upsertSender` sets that from the sending
 * address, so every Substack publication carries `substack.com` and a
 * domain-keyed merge would fold the whole platform into one entry.
 */

const DAY = 24 * 60 * 60 * 1000;

describe('the subscriptions list shows one entry per publication', () => {
  let prisma: PrismaClient;
  let userId: string;
  let sourceId: string;
  let feedSenderId: string;
  let mailSenderId: string;

  beforeAll(async () => {
    prisma = await setupTestDb();
  });

  afterAll(async () => {
    await teardownTestDb();
  });

  beforeEach(async () => {
    await prisma.userIssueEvent.deleteMany();
    await prisma.newsletterIssue.deleteMany();
    await prisma.subscription.deleteMany();
    await prisma.newsletterSource.deleteMany();
    await prisma.newsletterSender.deleteMany();
    await prisma.user.deleteMany();

    const user = await prisma.user.create({
      data: { email: `dedupe-${Date.now()}@example.com`, passwordHash: 'x' },
      select: { id: true },
    });
    userId = user.id;

    // The publication, keyed on its own domain.
    const source = await upsertSource(
      { prisma },
      { domain: 'platformer.news', name: 'Platformer', category: 'tech' },
    );
    sourceId = source.id;

    // The discovery sender a domain-form subscribe binds to…
    const feedSender = await prisma.newsletterSender.create({
      data: {
        fromEmail: 'feed+platformer-news@discovered.flimsi.local',
        fromName: 'Platformer',
        domain: 'platformer.news',
        category: 'tech',
      },
      select: { id: true },
    });
    feedSenderId = feedSender.id;

    // …and the one the publisher mails from. Note the domain: derived from the
    // From: address, so it is the *platform's*, not the publication's.
    const mailSender = await prisma.newsletterSender.create({
      data: {
        fromEmail: 'platformer@substack.com',
        fromName: 'Platformer',
        domain: 'substack.com',
      },
      select: { id: true },
    });
    mailSenderId = mailSender.id;
  });

  async function subscribeBoth() {
    await prisma.subscription.create({
      data: {
        userId,
        senderId: feedSenderId,
        sourceId,
        status: 'ACTIVE',
        deliverySource: 'RSS',
        costCentsOverride: 1500,
      },
    });
    await prisma.subscription.create({
      data: {
        userId,
        senderId: mailSenderId,
        sourceId,
        status: 'ACTIVE',
        deliverySource: 'PUBLISHER',
      },
    });
  }

  async function edition(senderId: string, subject: string) {
    return prisma.newsletterIssue.create({
      data: {
        senderId,
        subject,
        receivedAt: new Date(Date.now() - DAY),
        htmlStorageKey: `issues/${subject}.html`,
        contentHash: `${subject}-${Math.random()}`,
      },
      select: { id: true },
    });
  }

  it('collapses the two senders into one entry', async () => {
    await subscribeBoth();
    const { subscriptions } = await listSubscriptionsWithCost({ prisma }, userId);
    expect(subscriptions).toHaveLength(1);
  });

  it('surfaces the better route — publisher delivery, not the feed', async () => {
    await subscribeBoth();
    const { subscriptions } = await listSubscriptionsWithCost({ prisma }, userId);
    // Asserted before reading [0]: rows come back `createdAt desc`, so without
    // the merge the publisher row happens to sort first and this test would pass
    // on its accident rather than on the rule.
    expect(subscriptions).toHaveLength(1);
    const [item] = subscriptions;
    // The publisher is mailing this reader the whole edition; RSS is a feed the
    // publisher has never heard of. Showing RSS would understate the
    // subscription, and picking by row order would be arbitrary.
    expect(item!.deliverySource).toBe('PUBLISHER');
    // …and the offer to "subscribe directly" disappears, because there is no
    // longer anything better to move to.
    expect(item!.publisherSignupUrl).toBeNull();
  });

  it('keeps the publication’s own identity, not the sending platform’s', async () => {
    await subscribeBoth();
    const [item] = (await listSubscriptionsWithCost({ prisma }, userId)).subscriptions;
    // The winning row's sender domain is `substack.com`. Taking it would put
    // Substack's name and logo on every Substack publication in the list.
    expect(item!.senderDomain).toBe('platformer.news');
    expect(item!.senderName).toBe('Platformer');
  });

  it('counts the reader’s history across both senders', async () => {
    await subscribeBoth();
    for (const n of [1, 2, 3]) await edition(feedSenderId, `feed-${n}`);
    const mailed = await edition(mailSenderId, 'mailed-1');
    await prisma.userIssueEvent.create({
      data: { userId, issueId: mailed.id, eventType: 'READ', occurredAt: new Date() },
    });

    const [item] = (await listSubscriptionsWithCost({ prisma }, userId)).subscriptions;
    // Reporting only the winning row's would say "1 received" to someone holding
    // three feed editions and one email.
    expect(item!.issuesReceivedLast90Days).toBe(4);
    expect(item!.issuesReadLast90Days).toBe(1);
    expect(item!.readRate).toBeCloseTo(0.25);
  });

  it('charges the publication once, not once per sender', async () => {
    await subscribeBoth();
    const res = await listSubscriptionsWithCost({ prisma }, userId);
    expect(res.subscriptions[0]!.monthlyCostCents).toBe(1500);
    expect(res.totalMonthlyCostCents).toBe(1500);
    expect(res.paidCount).toBe(1);
    // The spend chart has to agree with the total beside it.
    expect(res.monthlySpendHistory.at(-1)!.totalCents).toBe(1500);
  });

  it('leaves a publication with a single row exactly as it was', async () => {
    // The overwhelmingly common case, and the one a merge could most easily
    // damage. A single-row group must be byte-identical to the old behaviour.
    await prisma.subscription.create({
      data: {
        userId,
        senderId: feedSenderId,
        sourceId,
        status: 'ACTIVE',
        deliverySource: 'RSS',
      },
    });
    await prisma.newsletterSource.update({
      where: { id: sourceId },
      data: { signupUrl: 'https://www.platformer.news/' },
    });

    const [item] = (await listSubscriptionsWithCost({ prisma }, userId)).subscriptions;
    expect(item!.deliverySource).toBe('RSS');
    expect(item!.senderId).toBe(feedSenderId);
    // Still offered, because on an RSS-only row there IS something better.
    expect(item!.publisherSignupUrl).toBe('https://www.platformer.news/');
  });

  it('never merges two publications, even on one ESP domain', async () => {
    // The failure mode worth naming. Both of these mail from `substack.com`; a
    // merge keyed on the sender domain would fold them into one entry and show
    // the reader one publication where they follow two.
    const other = await upsertSource(
      { prisma },
      { domain: 'thediff.co', name: 'The Diff', category: 'finance' },
    );
    const otherSender = await prisma.newsletterSender.create({
      data: { fromEmail: 'thediff@substack.com', fromName: 'The Diff', domain: 'substack.com' },
      select: { id: true },
    });
    await subscribeBoth();
    await prisma.subscription.create({
      data: {
        userId,
        senderId: otherSender.id,
        sourceId: other.id,
        status: 'ACTIVE',
        deliverySource: 'PUBLISHER',
      },
    });

    const { subscriptions } = await listSubscriptionsWithCost({ prisma }, userId);
    expect(subscriptions).toHaveLength(2);
    expect(subscriptions.map((s) => s.senderDomain).sort()).toEqual([
      'platformer.news',
      'thediff.co',
    ]);
  });

  it('never merges rows that belong to no publication', async () => {
    // An ingestion-born subscription knows only a sending identity and has no
    // `sourceId`. Two of them must stay two entries rather than collapsing into
    // a single "no source" bucket.
    for (const from of ['a@ingested.test', 'b@ingested.test']) {
      const s = await prisma.newsletterSender.create({
        data: { fromEmail: from, fromName: from, domain: 'ingested.test' },
        select: { id: true },
      });
      await prisma.subscription.create({
        data: { userId, senderId: s.id, status: 'ACTIVE', deliverySource: 'UNKNOWN' },
      });
    }
    const { subscriptions } = await listSubscriptionsWithCost({ prisma }, userId);
    expect(subscriptions).toHaveLength(2);
  });
});

/**
 * Showing one entry means unsubscribing has to stop the whole publication.
 *
 * The merge above is a display rule, but it creates an obligation underneath it:
 * a reader who clicks unsubscribe on one entry has said "stop sending me this
 * publication", and cancelling only the row that happened to be surfaced would
 * leave the sibling ACTIVE — so master fan-out keeps reaching them and the
 * publication comes straight back into the list. That is exactly the
 * "I unsubscribed and it is still here" that unsubscribing exists to prevent.
 */
describe('unsubscribing stops every route to the publication', () => {
  let prisma: PrismaClient;
  let userId: string;
  let sourceId: string;

  beforeAll(async () => {
    prisma = await setupTestDb();
  });

  afterAll(async () => {
    await teardownTestDb();
  });

  beforeEach(async () => {
    await prisma.subscription.deleteMany();
    await prisma.newsletterSource.deleteMany();
    await prisma.newsletterSender.deleteMany();
    await prisma.user.deleteMany();

    const user = await prisma.user.create({
      data: { email: `unsub-${Date.now()}@example.com`, passwordHash: 'x' },
      select: { id: true },
    });
    userId = user.id;
    const source = await upsertSource(
      { prisma },
      { domain: 'platformer.news', name: 'Platformer' },
    );
    sourceId = source.id;

    for (const [fromEmail, delivery, alias] of [
      [
        'feed+platformer-news@discovered.flimsi.local',
        'RSS',
        'u-aaaa1111+platformer@in.nevarroapp.com',
      ],
      ['platformer@substack.com', 'PUBLISHER', null],
    ] as const) {
      const sender = await prisma.newsletterSender.create({
        data: { fromEmail, fromName: 'Platformer', domain: 'platformer.news' },
        select: { id: true },
      });
      await prisma.subscription.create({
        data: {
          userId,
          senderId: sender.id,
          sourceId,
          status: 'ACTIVE',
          deliverySource: delivery,
          ...(alias ? { ingestAddress: alias } : {}),
        },
      });
    }
  });

  it('cancels both rows, and releases the alias', async () => {
    await unsubscribeUserFromSource(
      { prisma, config: {} as never, signer: {} as never },
      userId,
      sourceId,
    );

    const rows = await prisma.subscription.findMany({
      where: { userId },
      select: { status: true, provisionState: true, ingestAddress: true },
    });
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.status === 'UNSUBSCRIBED')).toBe(true);
    expect(rows.every((r) => r.provisionState === 'CANCELLED')).toBe(true);
    // Released on both: a straggler edition must not still route by alias.
    expect(rows.every((r) => r.ingestAddress === null)).toBe(true);
  });

  it('leaves the publication out of the list afterwards', async () => {
    await unsubscribeUserFromSource(
      { prisma, config: {} as never, signer: {} as never },
      userId,
      sourceId,
    );
    const { subscriptions } = await listSubscriptionsWithCost({ prisma }, userId);
    expect(subscriptions).toHaveLength(0);
  });

  it('runs the publisher-facing cascade against the row the publisher knows', async () => {
    // Only a publisher-delivered row carries their List-Unsubscribe headers; a
    // feed sender has nobody to tell. Starting at the feed row would waste the
    // one tier that can actually stop the mail.
    const cascaded: string[] = [];
    const publisherRow = await prisma.subscription.findFirstOrThrow({
      where: { userId, deliverySource: 'PUBLISHER' },
      select: { id: true },
    });

    await unsubscribeUserFromSource(
      {
        prisma,
        config: {} as never,
        signer: {} as never,
        runUnsubscribeCascade: async (id: string) => {
          cascaded.push(id);
        },
      },
      userId,
      sourceId,
    );
    expect(cascaded).toEqual([publisherRow.id]);
  });
});

/**
 * Keep / Watch / Cancel scores a publication, not a sending identity.
 *
 * `getCancelCandidates` built its own per-sender list and did not share the
 * merge, which was wrong in two ways at once. The visible one is a duplicate:
 * two rows carrying a price would recommend cancelling the same publication
 * twice. The one that actually mattered ran earlier — the paid-and-tenured
 * filter was applied per row, so the publisher row (younger, and carrying no
 * price of its own) was dropped before its editions were ever counted, and the
 * open rate was computed over the feed editions alone. A reader who opens every
 * emailed edition and ignores the feed was told to cancel.
 */
describe('cancel candidates score the publication, not the sender', () => {
  let prisma: PrismaClient;
  let userId: string;
  let sourceId: string;
  let feedSenderId: string;
  let mailSenderId: string;

  const YEAR_AGO = new Date(Date.now() - 365 * DAY);
  const YESTERDAY = new Date(Date.now() - DAY);

  beforeAll(async () => {
    prisma = await setupTestDb();
  });

  afterAll(async () => {
    await teardownTestDb();
  });

  beforeEach(async () => {
    await prisma.userIssueEvent.deleteMany();
    await prisma.newsletterIssue.deleteMany();
    await prisma.subscription.deleteMany();
    await prisma.newsletterSource.deleteMany();
    await prisma.newsletterSender.deleteMany();
    await prisma.user.deleteMany();

    const user = await prisma.user.create({
      data: { email: `cancel-${Date.now()}@example.com`, passwordHash: 'x' },
      select: { id: true },
    });
    userId = user.id;
    const source = await upsertSource(
      { prisma },
      { domain: 'platformer.news', name: 'Platformer' },
    );
    sourceId = source.id;

    const feed = await prisma.newsletterSender.create({
      data: {
        fromEmail: 'feed+platformer-news@discovered.flimsi.local',
        fromName: 'Platformer',
        domain: 'platformer.news',
      },
      select: { id: true },
    });
    feedSenderId = feed.id;
    const mail = await prisma.newsletterSender.create({
      // Note the name: the publisher's sender is the least reliable identity in
      // the group, so an entry taking it would be labelled wrongly.
      data: { fromEmail: 'platformer@substack.com', fromName: 'noreply', domain: 'substack.com' },
      select: { id: true },
    });
    mailSenderId = mail.id;

    // Paid, held for a year, delivering by feed…
    await prisma.subscription.create({
      data: {
        userId,
        senderId: feedSenderId,
        sourceId,
        status: 'ACTIVE',
        deliverySource: 'RSS',
        costCentsOverride: 1500,
        createdAt: YEAR_AGO,
      },
    });
    // …and, since yesterday, by email too.
    await prisma.subscription.create({
      data: {
        userId,
        senderId: mailSenderId,
        sourceId,
        status: 'ACTIVE',
        deliverySource: 'PUBLISHER',
        createdAt: YESTERDAY,
      },
    });
  });

  async function editions(senderId: string, prefix: string, count: number, read: number) {
    for (let n = 0; n < count; n += 1) {
      const issue = await prisma.newsletterIssue.create({
        data: {
          senderId,
          subject: `${prefix}-${n}`,
          receivedAt: new Date(Date.now() - 2 * DAY),
          htmlStorageKey: `issues/${prefix}-${n}.html`,
          contentHash: `${prefix}-${n}-${Math.random()}`,
        },
        select: { id: true },
      });
      if (n < read) {
        await prisma.userIssueEvent.create({
          data: { userId, issueId: issue.id, eventType: 'READ', occurredAt: new Date() },
        });
      }
    }
  }

  it('produces ONE candidate for a source with two rows, not two', async () => {
    // The duplicate this fold exists to prevent.
    //
    // Both rows priced **and both aged past the tenure cutoff** — that second
    // part is load bearing. With the publisher row a day old the old per-row
    // query filtered it out on tenure before it could duplicate anything, so
    // this test passed against the very shape it exists to catch. It only bites
    // once the publisher row is old enough to be a candidate in its own right,
    // which is simply what this reader looks like two months from now.
    await prisma.subscription.updateMany({
      where: { userId, senderId: mailSenderId },
      data: { costCentsOverride: 1500, createdAt: YEAR_AGO },
    });
    await editions(feedSenderId, 'feed', 8, 0);
    await editions(mailSenderId, 'mail', 2, 0);

    const candidates = await getCancelCandidates({ prisma }, userId);
    expect(candidates).toHaveLength(1);
    expect(candidates[0]!.monthlyPriceCents).toBe(1500);
  });

  it('does not recommend cancelling a publication the reader reads by email', async () => {
    // Eight feed editions ignored, four emailed editions all read: 4/12 = 33%,
    // above the 25% threshold, so this reader is engaged and must not be told to
    // cancel. Scored per row it was 0/8 on the feed alone — the worst possible
    // score — and the emailed evidence never entered the calculation.
    await editions(feedSenderId, 'feed', 8, 0);
    await editions(mailSenderId, 'mail', 4, 4);

    expect(await getCancelCandidates({ prisma }, userId)).toHaveLength(0);
  });

  it('still flags a publication the reader genuinely ignores', async () => {
    // The guard on the guard: merging must not make the surface toothless.
    await editions(feedSenderId, 'feed', 8, 0);
    await editions(mailSenderId, 'mail', 4, 0);

    const [candidate] = await getCancelCandidates({ prisma }, userId);
    expect(candidate!.openRate).toBe(0);
    expect(candidate!.issuesReceivedLast30Days).toBe(12);
    // Identity from the catalogue entry, not from the winning row's `noreply`.
    expect(candidate!.senderName).toBe('Platformer');
    // Keyed on the row the publisher would recognise, so cancelling lands there.
    expect(candidate!.senderId).toBe(mailSenderId);
  });

  it('judges tenure by the earliest row, not the newest', async () => {
    // The publisher row is a day old. If tenure were read from it — or from
    // whichever row won, which is the publisher row — a year-old subscription
    // would drop out of the surface entirely the day its first email arrived.
    //
    // This one does not bite against the old per-row code (which kept the
    // year-old feed row and reached the same count by a different route); it
    // guards the new grouped code against being "simplified" to read tenure off
    // `best`, which is the obvious wrong move here.
    await editions(feedSenderId, 'feed', 6, 0);
    expect(await getCancelCandidates({ prisma }, userId)).toHaveLength(1);
  });
});
