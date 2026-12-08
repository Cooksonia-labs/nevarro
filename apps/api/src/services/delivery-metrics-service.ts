import type { Prisma, PrismaClient } from '@prisma/client';

/**
 * Every synthetic sender Nevarro manufactures for itself carries this suffix:
 * `welcome.flimsi.local` (onboarding), `web-clips.flimsi.local` (clips),
 * `shared.flimsi.local`, `discovered.flimsi.local`, `import.flimsi.local`.
 * A real publisher never does. One suffix covers the whole set, so adding a
 * sixth synthetic kind does not silently start counting as a publisher.
 */
export const SYNTHETIC_SENDER_SUFFIX = '.flimsi.local';

export interface DeliveryMetrics {
  /** Editions a publisher actually delivered to one named reader. */
  editionsDeliveredByPublisher: number;
  /** Every row with `deliveredToUserId` set, whichever of the four writers made it. */
  editionsDeliveredTotal: number;
  /** When the most recent publisher delivery arrived; null if there has never been one. */
  lastPublisherDeliveryAt: string | null;
  /** How many distinct publications have ever delivered — publications, not editions. */
  distinctPublishersDelivered: number;
}

/**
 * The predicate that isolates the ingestion-worker path from the other three
 * writers of `deliveredToUserId`.
 *
 * `kind = NEWSLETTER` drops web clips (`WEB_CLIP`) and direct shares (`SHARED`).
 * The domain test drops onboarding's welcome issue, which is also `NEWSLETTER`.
 * What survives can only have come from `workers/email-ingestion-worker.js:462`.
 *
 * **`Subscription.deliverySource = PUBLISHER` is deliberately not part of this.**
 * It corroborates, but it is a column of `subscriptions` — a *different row*,
 * which can be absent, `UNKNOWN`, or deleted while the edition it describes
 * still sits in the table. Joining it would let a subscription edit silently
 * decrement a count of editions that were genuinely delivered. The predicate
 * here is intrinsic to the edition, so the number can only change when editions
 * do. (Measured 2026-09-13 against production: both readings gave 9, so this
 * costs nothing today and protects against a later divergence.)
 */
function publisherDeliveryWhere(): Prisma.NewsletterIssueWhereInput {
  return {
    deliveredToUserId: { not: null },
    kind: 'NEWSLETTER',
    sender: { fromEmail: { not: { endsWith: SYNTHETIC_SENDER_SUFFIX } } },
  };
}

/**
 * Four numbers answering "is publisher delivery working", so that question costs
 * one request rather than an investigation. Counts and one timestamp only —
 * never a subject, sender name, address, alias or body. See
 * `followups/delivery-metrics-endpoint.md`.
 */
export async function getDeliveryMetrics(deps: { prisma: PrismaClient }): Promise<DeliveryMetrics> {
  const { prisma } = deps;
  const where = publisherDeliveryWhere();

  const [editionsDeliveredByPublisher, editionsDeliveredTotal, newest, publishers] =
    await Promise.all([
      prisma.newsletterIssue.count({ where }),
      prisma.newsletterIssue.count({ where: { deliveredToUserId: { not: null } } }),
      prisma.newsletterIssue.findFirst({
        where,
        orderBy: { receivedAt: 'desc' },
        select: { receivedAt: true },
      }),
      prisma.newsletterIssue.findMany({
        where,
        distinct: ['senderId'],
        select: { senderId: true },
      }),
    ]);

  return {
    editionsDeliveredByPublisher,
    editionsDeliveredTotal,
    lastPublisherDeliveryAt: newest?.receivedAt.toISOString() ?? null,
    distinctPublishersDelivered: publishers.length,
  };
}
