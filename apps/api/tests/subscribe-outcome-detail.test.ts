import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';
import { processSubscribeJob } from '../src/workers/subscribe-workers.js';
import type { PrismaClient } from '@prisma/client';

/**
 * What a rung-down row is allowed to say about itself.
 *
 * `SubscriptionEvent.reason` is the only place a failed subscribe is ever read
 * back — there is no other trace once the job leaves the queue. So an outcome
 * that names *our* defect has to carry the evidence for it, or the row is
 * indistinguishable from a publisher who simply said no.
 *
 * ## Why this file exists
 *
 * The first real run of the ladder against live publishers (10 subscriptions,
 * 2026-09-05) came back 0/10, and 5 of those 10 were undiagnosable:
 *
 * - **3 × `attempt did not complete: BROWSER_ERROR`** — the thrown message was
 *   sitting on `SolveResult.error` and dropped when the detail was built, so
 *   nothing distinguished a navigation timeout from a crashed Chromium.
 * - **2 × `attempt did not complete: PUBLISHER_REFUSED`** — no status, so
 *   nothing separated "blocked us as a bot" (403) from "bad minute on their
 *   server" (5xx). Those two have opposite fixes.
 *
 * The assertions below are on the *evidence*, not the enum name. Asserting the
 * state reached `RUNG_DOWN` would have passed against the broken version — it
 * did reach `RUNG_DOWN`, that was never the bug.
 */

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

describe('a rung-down subscribe records why', () => {
  let prisma: PrismaClient;

  beforeAll(async () => {
    prisma = await setupTestDb();
  });

  afterAll(async () => {
    await teardownTestDb();
  });

  beforeEach(async () => {
    await prisma.subscriptionEvent.deleteMany();
    await prisma.subscription.deleteMany();
    await prisma.newsletterSource.deleteMany();
    await prisma.newsletterSender.deleteMany();
    await prisma.user.deleteMany();
  });

  async function seed() {
    const tag = Math.random().toString(36).slice(2, 8);
    const user = await prisma.user.create({ data: { email: `reader-${tag}@example.com` } });
    const sender = await prisma.newsletterSender.create({
      data: {
        fromEmail: `feed+pub-${tag}@discovered.flimsi.local`,
        fromName: 'Pub',
        domain: 'pub.test',
      },
    });
    const source = await prisma.newsletterSource.create({
      data: {
        domain: `pub-${tag}.test`,
        name: 'Pub',
        signupUrl: 'https://pub.test/subscribe',
        paid: false,
        senderId: sender.id,
      },
    });
    return prisma.subscription.create({
      data: {
        userId: user.id,
        senderId: sender.id,
        sourceId: source.id,
        status: 'ACTIVE',
        subscribeState: 'REQUESTED',
        ingestAddress: `u-${tag}@in.nevarroapp.com`,
      },
    });
  }

  const job = (subscriptionId: string) =>
    ({
      data: { subscriptionId, domain: 'pub.test' },
      token: 'tok',
      moveToDelayed: async () => {},
    }) as never;

  /** The reason on the row's last transition — the operator-facing trail. */
  async function lastReason(subscriptionId: string): Promise<string> {
    const events = await prisma.subscriptionEvent.findMany({
      where: { subscriptionId, toState: 'RUNG_DOWN' },
      orderBy: { at: 'desc' },
      take: 1,
    });
    return events[0]?.reason ?? '';
  }

  async function runWith(result: Record<string, unknown>) {
    const sub = await seed();
    await processSubscribeJob(
      { prisma, logger, attempt: vi.fn().mockResolvedValue(result) } as never,
      job(sub.id),
    );
    return lastReason(sub.id);
  }

  it('carries the thrown message when the browser is what failed', async () => {
    const reason = await runWith({
      outcome: 'BROWSER_ERROR',
      error: 'page.goto: net::ERR_CONNECTION_TIMED_OUT',
      fieldsSeen: 0,
    });

    // The bug: this was a bare "BROWSER_ERROR" for 3 of 10 production rows.
    expect(reason).toContain('ERR_CONNECTION_TIMED_OUT');
  });

  it('carries the status when the publisher is what refused', async () => {
    const reason = await runWith({ outcome: 'PUBLISHER_REFUSED', status: 403, fieldsSeen: 2 });

    // 403 (blocked as a bot) and 503 (bad minute) have opposite fixes.
    expect(reason).toContain('403');
  });

  it('still prefers the publisher’s own success signal when there is one', async () => {
    // `successSignal` is the richer, publisher-authored explanation. It must
    // keep winning — the new fallbacks are for the outcomes that lack it.
    const reason = await runWith({
      outcome: 'SILENTLY_SWALLOWED',
      successSignal: 'form still present, nothing said',
      error: 'should not be preferred over the signal',
      fieldsSeen: 3,
    });

    expect(reason).toContain('form still present, nothing said');
    expect(reason).not.toContain('should not be preferred');
  });

  it('says only the outcome when there is genuinely nothing else to say', async () => {
    // No invented detail, and no dangling separator.
    const reason = await runWith({ outcome: 'NO_FORM', fieldsSeen: 0 });

    expect(reason).toContain('NO_FORM');
    expect(reason).not.toContain('—');
  });

  // F-25: the injection detector's verdict now reaches the audit trail.
  describe('a signup page that reads as instructions', () => {
    const INJECTED = {
      anomalous: true,
      anomalyMatches: [
        'ignore\\s+(all\\s+|any\\s+)?(previous|prior|above|earlier)\\s+instructions?',
      ],
    };

    async function reasonFor(result: Record<string, unknown>, toState: string) {
      const sub = await seed();
      logger.warn.mockClear();
      await processSubscribeJob(
        { prisma, logger, attempt: vi.fn().mockResolvedValue(result) } as never,
        job(sub.id),
      );
      const event = await prisma.subscriptionEvent.findFirst({
        where: { subscriptionId: sub.id, toState: toState as never },
        orderBy: { at: 'desc' },
      });
      return event?.reason ?? '';
    }

    it('records it on a rung-down row', async () => {
      const reason = await reasonFor(
        { outcome: 'NO_FORM', fieldsSeen: 0, ...INJECTED },
        'RUNG_DOWN',
      );
      expect(reason).toContain('looked like instructions');
    });

    it('records it on an accepted row too, where it matters most', async () => {
      const reason = await reasonFor(
        { outcome: 'ACCEPTED', successSignal: 'thanks', frameIndex: 0, fieldsSeen: 1, ...INJECTED },
        'AWAITING_CONFIRMATION',
      );
      expect(reason).toContain('submitted and accepted');
      expect(reason).toContain('looked like instructions');
    });

    it('logs it at warn', async () => {
      await reasonFor({ outcome: 'NO_FORM', fieldsSeen: 0, ...INJECTED }, 'RUNG_DOWN');
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ matches: INJECTED.anomalyMatches }),
        'signup page carried instruction-shaped text',
      );
    });

    it('records where an accepted form posted when that was off-site (F-28)', async () => {
      const reason = await reasonFor(
        {
          outcome: 'ACCEPTED',
          successSignal: 'thanks',
          frameIndex: 0,
          fieldsSeen: 1,
          formActionOffSiteHost: 'list.esp.example.org',
        },
        'AWAITING_CONFIRMATION',
      );
      expect(reason).toContain('form posts to list.esp.example.org');
    });

    it('adds nothing for a clean page', async () => {
      const reason = await reasonFor(
        { outcome: 'NO_FORM', fieldsSeen: 0, anomalous: false, anomalyMatches: [] },
        'RUNG_DOWN',
      );
      expect(reason).not.toContain('looked like instructions');
    });
  });
});
