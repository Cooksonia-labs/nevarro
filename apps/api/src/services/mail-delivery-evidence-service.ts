import type { EmailEventType, PrismaClient } from '@prisma/client';

/**
 * Evidence that outbound mail DELIVERED, as opposed to that a worker armed.
 *
 * The question "is outbound mail working" cost a production investigation and
 * still could not be answered, because the answer was already in the database
 * and nothing could read it. `EmailEvent` has been recording Postmark's
 * delivery, bounce and complaint callbacks — with `messageId`, `recipient` and
 * `occurredAt`, all indexed — and **no code anywhere queried the table**. The
 * provider tells us whether a message arrived, we write it down, and then the
 * only way to see it was a database console.
 *
 * Three signals that fail independently, reported separately and never summed:
 *
 *   * `events` — what the PROVIDER says happened. A DELIVERY row is Postmark
 *     confirming it handed the message to the receiving server. This is the
 *     only one of the three that is evidence of delivery.
 *   * `queue` — what BullMQ holds. `completed` means the send job ran without
 *     throwing, which is NOT delivery: the transport can return 200 for a
 *     message that later hard-bounces.
 *   * `transportConfigured` — whether a real transport exists at all.
 *     `selectEmailTransport` falls back to a logging stub that resolves having
 *     sent nothing, so a queue full of `completed` jobs is consistent with zero
 *     mail ever leaving the building.
 *   * `eventWebhookConfigured` — whether anything is RECORDING provider
 *     callbacks. `POST /webhooks/postmark/events` is the only writer of
 *     `EmailEvent`, and it 503s until `POSTMARK_WEBHOOK_SECRET` is set. Until
 *     the provider is pointed at it, `events` is structurally zero no matter how
 *     much mail arrives.
 *
 * The last one exists because its absence makes the first one LIE, and the two
 * failures are indistinguishable from the numbers alone: measured on 2026-10-09,
 * production had 63 Postmark-confirmed deliveries and zero `EmailEvent` rows,
 * because no webhook had ever been configured. `DELIVERY: 0` was therefore the
 * exact shape of a total outage while every message was in fact being delivered.
 * A zero that cannot say whether anyone was counting is not a measurement.
 *
 * A caller that merges these back into one number has undone the point.
 */
export interface MailDeliveryEvidence {
  /** Provider callbacks in the window, by type. DELIVERY is the delivery signal. */
  events: Record<EmailEventType, number>;
  /** The most recent provider-confirmed delivery, or null if there has never been one. */
  lastDelivery: { messageId: string | null; occurredAt: string } | null;
  /**
   * How far back `events` looks. Stated because a zero over one hour and a zero
   * over thirty days are different findings.
   */
  windowHours: number;
  /** Distinct recipients delivered to in the window — a count, never an address. */
  distinctRecipientsDelivered: number;
  /**
   * Whether the provider event webhook can record anything. When false, every
   * count in `events` is "nobody was counting", not "nothing happened" — read
   * `eventsAreMeasured` before drawing any conclusion from a zero.
   */
  eventWebhookConfigured: boolean;
  /**
   * `eventWebhookConfigured && events are therefore trustworthy`. Named
   * separately so a caller reads one boolean instead of re-deriving the
   * inference, and so the dashboard can say "not instrumented" rather than
   * rendering a zero that looks like an outage.
   */
  eventsAreMeasured: boolean;
}

/**
 * BullMQ counts for `email.send`.
 *
 * **`completed` and `failed` are CAPPED, not totals.** The queue is created with
 * `removeOnComplete: 1000` and `removeOnFail: 5000`, so these are "retained in
 * Redis right now". Reporting them as lifetime totals is the same class of
 * error as trusting a paginated API's first page. `capped` carries the ceiling
 * so a reader can tell a real 1000 from a truncated one.
 */
export interface EmailSendQueueCounts {
  waiting: number;
  active: number;
  completed: number;
  failed: number;
  delayed: number;
  capped: { completed: number; failed: number };
}

export interface MailDeliveryDeps {
  prisma: PrismaClient;
  /**
   * Absent when the queue is not wired (tests, or NODE_ENV=test).
   *
   * `getJobCounts` is optional on the TYPE because the queue reaches this from
   * `UnsubscribeCascadeDeps`, whose interface is deliberately narrow so tests
   * can inject a double that only implements `add`. A double therefore has no
   * counts to give, and the honest answer is `null` — "not wired here" — not a
   * row of zeroes that reads as "measured, nothing in the queue".
   */
  emailSendQueue?: object;
  /** Whether a REAL transport is configured, not the resolve-and-drop stub. */
  transportConfigured: boolean;
  /**
   * Whether `POSTMARK_WEBHOOK_SECRET` is set, i.e. whether the only writer of
   * `EmailEvent` can accept a callback. Defaults to `false`, so a caller that
   * forgets to pass it gets "we were not counting" rather than a confident zero.
   */
  eventWebhookConfigured?: boolean;
}

const EVENT_TYPES: EmailEventType[] = [
  'DELIVERY',
  'BOUNCE',
  'SPAM_COMPLAINT',
  'OPEN',
  'CLICK',
  'SUBSCRIPTION_CHANGE',
];

export async function getMailDeliveryEvidence(
  deps: MailDeliveryDeps,
  windowHours = 24,
): Promise<MailDeliveryEvidence> {
  const since = new Date(Date.now() - windowHours * 60 * 60 * 1000);

  const grouped = await deps.prisma.emailEvent.groupBy({
    by: ['type'],
    where: { occurredAt: { gte: since } },
    _count: { _all: true },
  });

  // Every type present with an explicit 0 rather than omitted. An absent key
  // reads as "not measured"; a 0 reads as "measured, none happened", and those
  // are the two answers this endpoint exists to tell apart.
  const events = Object.fromEntries(EVENT_TYPES.map((t) => [t, 0])) as Record<
    EmailEventType,
    number
  >;
  for (const row of grouped) events[row.type] = row._count._all;

  const last = await deps.prisma.emailEvent.findFirst({
    where: { type: 'DELIVERY' },
    orderBy: { occurredAt: 'desc' },
    select: { messageId: true, occurredAt: true },
  });

  // `distinct` on recipient rather than a set built in memory: the window can
  // span every delivery the system has ever made.
  const recipients = await deps.prisma.emailEvent.findMany({
    where: { type: 'DELIVERY', occurredAt: { gte: since } },
    distinct: ['recipient'],
    select: { recipient: true },
  });

  return {
    events,
    lastDelivery: last
      ? { messageId: last.messageId, occurredAt: last.occurredAt.toISOString() }
      : null,
    windowHours,
    distinctRecipientsDelivered: recipients.length,
    eventWebhookConfigured: deps.eventWebhookConfigured === true,
    eventsAreMeasured: deps.eventWebhookConfigured === true,
  };
}

interface CountableQueue {
  getJobCounts(...types: string[]): Promise<Record<string, number>>;
}

/**
 * Narrow the queue to "can report counts", at runtime.
 *
 * Typed as `object` on the way in rather than structurally, because the real
 * BullMQ `Queue` and the narrow `UnsubQueueLike` a test injects have no
 * properties in common — a structural optional type is a weak type and
 * TypeScript rejects the assignment outright. The guard is what keeps an
 * injected double from being asked for counts it does not have.
 */
function asCountableQueue(queue: object | undefined): CountableQueue | null {
  if (!queue) return null;
  const candidate = queue as Partial<CountableQueue>;
  return typeof candidate.getJobCounts === 'function' ? (candidate as CountableQueue) : null;
}

export async function getEmailSendQueueCounts(
  deps: MailDeliveryDeps,
): Promise<EmailSendQueueCounts | null> {
  const counts = asCountableQueue(deps.emailSendQueue);
  if (!counts) return null;
  const c = await counts.getJobCounts('waiting', 'active', 'completed', 'failed', 'delayed');
  return {
    waiting: c.waiting ?? 0,
    active: c.active ?? 0,
    completed: c.completed ?? 0,
    failed: c.failed ?? 0,
    delayed: c.delayed ?? 0,
    capped: { completed: 1000, failed: 5000 },
  };
}
