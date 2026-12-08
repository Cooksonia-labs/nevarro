import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';
import { processSubscribeJob } from '../src/workers/subscribe-workers.js';
import { upsertSource } from '../src/services/sources/source-service.js';
import type { PrismaClient } from '@prisma/client';

/**
 * A publication that charges money is never ours to sign up for.
 *
 * ## Why this is a gate and not a preference
 *
 * Measured across the catalog from clean egress, **8 of the 9 paid publications
 * locate a signup form** — almost certainly a free-tier or newsletter-only box
 * beside the paywall. Left to the ordinary path the worker fills it, receives a
 * `200`, and records a subscription that never delivers the thing the reader
 * tapped. A located paywall form is a trap, and an HTTP 200 is not an oracle.
 *
 * So the assertion that matters here is a **negative**: the solver is never
 * called. Asserting only on the resulting state would pass just as happily if
 * we submitted the form first and then handed off — which is the failure.
 */

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

describe('a publication that charges money', () => {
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
    logger.info.mockClear();
  });

  async function seed({ paid }: { paid: boolean }) {
    const user = await prisma.user.create({
      data: { email: `reader-${Math.random().toString(36).slice(2)}@example.com` },
    });
    const sender = await prisma.newsletterSender.create({
      data: {
        fromEmail: `feed+paidpub-${Math.random().toString(36).slice(2)}@discovered.flimsi.local`,
        fromName: 'Paid Pub',
        domain: 'paidpub.test',
      },
    });
    const source = await prisma.newsletterSource.create({
      data: {
        domain: `paidpub-${Math.random().toString(36).slice(2)}.test`,
        name: 'Paid Pub',
        // The trap: a signup URL IS present and a form IS locatable. That is the
        // real shape of 8 of the 9, not a hypothetical.
        signupUrl: 'https://paidpub.test/subscribe',
        paid,
        senderId: sender.id,
      },
    });
    const sub = await prisma.subscription.create({
      data: {
        userId: user.id,
        senderId: sender.id,
        sourceId: source.id,
        status: 'ACTIVE',
        subscribeState: 'REQUESTED',
        ingestAddress: `u-paid${Math.random().toString(36).slice(2, 8)}@in.nevarroapp.com`,
      },
    });
    return { user, source, sub };
  }

  const job = (subscriptionId: string) =>
    ({
      data: { subscriptionId, domain: 'paidpub.test' },
      token: 'tok',
      moveToDelayed: async () => {},
    }) as never;

  it('never calls the solver, even though the form is right there', async () => {
    const { sub } = await seed({ paid: true });
    const attempt = vi.fn();

    const result = await processSubscribeJob({ prisma, logger, attempt } as never, job(sub.id));

    // The assertion this file exists for.
    expect(attempt).not.toHaveBeenCalled();
    expect(result).toMatchObject({ outcome: 'needs_human', reason: 'paid' });
  });

  it('leaves the reader a route rather than a failure', async () => {
    const { sub } = await seed({ paid: true });
    await processSubscribeJob({ prisma, logger, attempt: vi.fn() } as never, job(sub.id));

    const after = await prisma.subscription.findUniqueOrThrow({ where: { id: sub.id } });
    expect(after.subscribeState).toBe('NEEDS_HUMAN');
    // Never "we couldn't finish this one". Nothing failed — it costs money.
    expect(after.provisionDetail).toContain('never take payment');
    expect(after.provisionDetail).not.toContain('CAPTCHA');
  });

  it('records why, so the handoff can explain itself', async () => {
    const { sub } = await seed({ paid: true });
    await processSubscribeJob({ prisma, logger, attempt: vi.fn() } as never, job(sub.id));

    const events = await prisma.subscriptionEvent.findMany({ where: { subscriptionId: sub.id } });
    expect(events.some((e) => e.reason.includes('only the reader can authorise payment'))).toBe(
      true,
    );
  });

  it('still runs the solver for a free publication', async () => {
    // The gate has to be narrow. If it fired on everything this file would pass
    // while the product did nothing.
    const { sub } = await seed({ paid: false });
    const attempt = vi.fn().mockResolvedValue({ outcome: 'NO_FORM', fieldsSeen: 0 });

    await processSubscribeJob({ prisma, logger, attempt } as never, job(sub.id));

    expect(attempt).toHaveBeenCalledTimes(1);
  });
});

describe('upsertSource and the paid flag', () => {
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

  it('raises the flag when a caller knows the publication charges', async () => {
    const row = await upsertSource({ prisma }, { domain: 'charges.test', name: 'X', paid: true });
    expect(row.paid).toBe(true);
  });

  it('never lets a later caller clear it', async () => {
    // The case this protects: a subscribe from a surface that never read the
    // catalog passes `paid: false` by default and would silently un-gate a
    // paywall we already knew about. A stale `true` costs a reader one
    // dismissable handoff; a wrong `false` fills a paywall form.
    await upsertSource({ prisma }, { domain: 'charges.test', name: 'X', paid: true });
    const after = await upsertSource(
      { prisma },
      { domain: 'charges.test', name: 'X', paid: false },
    );
    expect(after.paid).toBe(true);
  });

  it('leaves it alone when a caller says nothing', async () => {
    await upsertSource({ prisma }, { domain: 'charges.test', name: 'X', paid: true });
    const after = await upsertSource({ prisma }, { domain: 'charges.test', name: 'X' });
    expect(after.paid).toBe(true);
  });

  it('defaults to free, because unknown is not paid', async () => {
    const row = await upsertSource({ prisma }, { domain: 'free.test', name: 'Y' });
    expect(row.paid).toBe(false);
  });
});
