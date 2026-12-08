/**
 * Outbound mail: did it ARRIVE.
 *
 * Written from the symptom. Production could not answer "is outbound mail
 * working" during a five-hour outage, and the reason was not missing data —
 * `EmailEvent` had been recording every Postmark delivery, bounce and complaint
 * callback, indexed on `recipient`, `messageId` and `type`. **No code anywhere
 * read the table.** The only available signals were `email send worker armed`
 * (liveness) and a BullMQ `completed` count (the job did not throw), and both
 * were reported as delivery. Neither is.
 *
 * These pin the three distinctions that made that mistake possible.
 */
import { describe, expect, it } from 'vitest';
import {
  getEmailSendQueueCounts,
  getMailDeliveryEvidence,
} from '../src/services/mail-delivery-evidence-service.js';

type Row = { type: string; recipient: string; messageId: string | null; occurredAt: Date };

/** Minimal Prisma stand-in: the three calls the service makes, over fixed rows. */
function prismaWith(rows: Row[]) {
  const within = (since: Date) => rows.filter((r) => r.occurredAt >= since);
  return {
    emailEvent: {
      groupBy: async ({ where }: { where: { occurredAt: { gte: Date } } }) => {
        const counts = new Map<string, number>();
        for (const r of within(where.occurredAt.gte))
          counts.set(r.type, (counts.get(r.type) ?? 0) + 1);
        return [...counts].map(([type, n]) => ({ type, _count: { _all: n } }));
      },
      findFirst: async ({ where }: { where: { type: string } }) => {
        const matching = rows
          .filter((r) => r.type === where.type)
          .sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime());
        return matching[0] ?? null;
      },
      findMany: async ({ where }: { where: { occurredAt: { gte: Date } } }) => {
        const seen = new Set<string>();
        return within(where.occurredAt.gte)
          .filter((r) => r.type === 'DELIVERY')
          .filter((r) => (seen.has(r.recipient) ? false : (seen.add(r.recipient), true)))
          .map((r) => ({ recipient: r.recipient }));
      },
    },
  } as any;
}

const hoursAgo = (h: number) => new Date(Date.now() - h * 60 * 60 * 1000);

describe('outbound delivery evidence', () => {
  it('reports a provider-confirmed delivery with its message id', async () => {
    const prisma = prismaWith([
      {
        type: 'DELIVERY',
        recipient: 'reader@example.com',
        messageId: 'pm-msg-1',
        occurredAt: hoursAgo(1),
      },
    ]);
    const out = await getMailDeliveryEvidence({ prisma, transportConfigured: true });
    expect(out.events.DELIVERY).toBe(1);
    expect(out.lastDelivery?.messageId).toBe('pm-msg-1');
    expect(out.distinctRecipientsDelivered).toBe(1);
  });

  /**
   * The distinction the outage turned on. A queue full of `completed` jobs and
   * zero DELIVERY events is the exact shape of "the transport accepted
   * everything and nothing arrived" — including the logging stub, which
   * resolves having sent nothing.
   */
  it('reports zero deliveries even when every send job completed', async () => {
    const out = await getMailDeliveryEvidence({
      prisma: prismaWith([]),
      transportConfigured: true,
    });
    const queue = await getEmailSendQueueCounts({
      prisma: prismaWith([]),
      transportConfigured: true,
      emailSendQueue: {
        getJobCounts: async () => ({
          waiting: 0,
          active: 0,
          completed: 812,
          failed: 0,
          delayed: 0,
        }),
      },
    });
    expect(queue?.completed).toBe(812);
    expect(out.events.DELIVERY).toBe(0);
    expect(out.lastDelivery).toBeNull();
  });

  /** An absent type must read as a measured zero, not as "not measured". */
  it('names every event type even when none occurred', async () => {
    const out = await getMailDeliveryEvidence({
      prisma: prismaWith([]),
      transportConfigured: false,
      eventWebhookConfigured: true,
    });
    for (const t of ['DELIVERY', 'BOUNCE', 'SPAM_COMPLAINT', 'OPEN', 'CLICK'] as const) {
      expect(out.events[t]).toBe(0);
    }
  });

  /**
   * The production state on 2026-10-09, and the reason `eventsAreMeasured`
   * exists. Postmark had 63 confirmed deliveries and zero bounces; the
   * `EmailEvent` table had nothing at all, because no webhook was ever pointed
   * at `POST /webhooks/postmark/events` and that route is its only writer.
   *
   * Every number below is identical to a total mail outage. The ONLY thing that
   * separates "nothing arrived" from "nobody was counting" is the flag, so a
   * reader that trusts the zero draws the exact opposite of the truth.
   */
  it('a zero with no webhook configured is NOT evidence that mail failed', async () => {
    const unrecorded = await getMailDeliveryEvidence({
      prisma: prismaWith([]),
      transportConfigured: true,
      eventWebhookConfigured: false,
    });
    expect(unrecorded.events.DELIVERY).toBe(0);
    expect(unrecorded.lastDelivery).toBeNull();
    expect(unrecorded.eventsAreMeasured).toBe(false);
    expect(unrecorded.eventWebhookConfigured).toBe(false);

    // Same zeroes, webhook armed: now the zero is a real finding.
    const measured = await getMailDeliveryEvidence({
      prisma: prismaWith([]),
      transportConfigured: true,
      eventWebhookConfigured: true,
    });
    expect(measured.events).toEqual(unrecorded.events);
    expect(measured.eventsAreMeasured).toBe(true);

    // The counts cannot tell the two apart — which is the whole point.
    expect(measured.events.DELIVERY).toBe(unrecorded.events.DELIVERY);
  });

  /** Omitting the flag must fail closed, not assert that we were counting. */
  it('defaults to NOT measured when the caller omits the flag', async () => {
    const out = await getMailDeliveryEvidence({
      prisma: prismaWith([]),
      transportConfigured: true,
    });
    expect(out.eventsAreMeasured).toBe(false);
  });

  it('excludes events older than the window, and states the window', async () => {
    const prisma = prismaWith([
      { type: 'DELIVERY', recipient: 'a@example.com', messageId: 'old', occurredAt: hoursAgo(72) },
      { type: 'DELIVERY', recipient: 'b@example.com', messageId: 'new', occurredAt: hoursAgo(2) },
    ]);
    const day = await getMailDeliveryEvidence({ prisma, transportConfigured: true }, 24);
    expect(day.events.DELIVERY).toBe(1);
    expect(day.windowHours).toBe(24);

    const week = await getMailDeliveryEvidence({ prisma, transportConfigured: true }, 24 * 7);
    expect(week.events.DELIVERY).toBe(2);

    // `lastDelivery` is deliberately NOT window-bound: "the last time anything
    // was delivered" is the useful answer when the window is empty.
    expect(day.lastDelivery?.messageId).toBe('new');
  });

  it('counts a bounce as a bounce, not as a delivery', async () => {
    const prisma = prismaWith([
      { type: 'BOUNCE', recipient: 'gone@example.com', messageId: 'b1', occurredAt: hoursAgo(1) },
    ]);
    const out = await getMailDeliveryEvidence({ prisma, transportConfigured: true });
    expect(out.events.BOUNCE).toBe(1);
    expect(out.events.DELIVERY).toBe(0);
    expect(out.lastDelivery).toBeNull();
  });
});

describe('email.send queue counts', () => {
  it('returns null when the queue is not wired, rather than zeroes', async () => {
    const base = { prisma: prismaWith([]), transportConfigured: true };
    expect(await getEmailSendQueueCounts(base)).toBeNull();
    // An injected double implementing only `add` — what the test wiring passes.
    // Zeroes here would read as "measured, queue empty", which is a different
    // and wrong answer.
    expect(
      await getEmailSendQueueCounts({ ...base, emailSendQueue: { add: async () => {} } }),
    ).toBeNull();
  });

  it('carries the retention ceilings, because completed/failed are capped', async () => {
    const counts = await getEmailSendQueueCounts({
      prisma: prismaWith([]),
      transportConfigured: true,
      emailSendQueue: {
        getJobCounts: async () => ({
          waiting: 3,
          active: 1,
          completed: 1000,
          failed: 7,
          delayed: 0,
        }),
      },
    });
    // 1000 completed is exactly the retention cap, so it cannot be read as a
    // lifetime total — the ceiling travels with the number so a caller can tell.
    expect(counts).toMatchObject({ waiting: 3, active: 1, completed: 1000, failed: 7 });
    expect(counts?.capped).toEqual({ completed: 1000, failed: 5000 });
  });
});
