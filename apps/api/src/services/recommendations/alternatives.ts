import { AlternativeOutcome, Prisma, type PrismaClient, SubscriptionStatus } from '@prisma/client';
import { ALTERNATIVES_DEFAULT_LIMIT, ALTERNATIVES_READ_TIME_FLOOR_RATIO } from './constants.js';

export interface AlternativesDependencies {
  prisma: PrismaClient;
}

export interface AlternativeSender {
  id: string;
  fromName: string;
  fromEmail: string;
  domain: string;
  category: string | null;
  costCents: number | null;
  avgReadSeconds: number | null;
  similarityScore: number;
}

export interface AlternativesResult {
  fromSender: {
    id: string;
    fromName: string;
    category: string | null;
    costCents: number | null;
    avgReadSeconds: number | null;
    hasEmbedding: boolean;
  };
  alternatives: AlternativeSender[];
}

interface CandidateRow {
  id: string;
  from_name: string;
  from_email: string;
  domain: string;
  category: string | null;
  cost_cents: number | null;
  avg_read_seconds: number | null;
  distance: number | null;
}

/**
 * Finds up to `limit` alternative senders for `fromSenderId` in the user's
 * cancel flow. Filters: same category, free or cheaper than the current
 * sender, average read time at least ALTERNATIVES_READ_TIME_FLOOR_RATIO
 * of the current sender's average (when both sides have data). Rank: if
 * the current sender has an embedding, by pgvector cosine distance;
 * otherwise by `avg_read_seconds DESC` as a quality proxy.
 *
 * Senders the user is already actively subscribed to and the sender
 * itself are excluded.
 *
 * Embedding population is async (not part of the request path), so the
 * function degrades gracefully when embeddings are missing.
 */
export async function getAlternativesForSender(
  deps: AlternativesDependencies,
  userId: string,
  fromSenderId: string,
  opts: { limit?: number } = {},
): Promise<AlternativesResult | null> {
  const { prisma } = deps;
  const limit = opts.limit ?? ALTERNATIVES_DEFAULT_LIMIT;

  const fromSender = await prisma.newsletterSender.findUnique({
    where: { id: fromSenderId },
    select: {
      id: true,
      fromName: true,
      category: true,
      costCents: true,
      avgReadSeconds: true,
    },
  });
  if (!fromSender) return null;

  const hasEmbeddingRow = await prisma.$queryRaw<{ has: boolean }[]>(Prisma.sql`
    SELECT (embedding IS NOT NULL) AS has
    FROM newsletter_senders
    WHERE id = ${fromSenderId}
  `);
  const hasEmbedding = hasEmbeddingRow[0]?.has ?? false;

  const subs = await prisma.subscription.findMany({
    where: { userId, status: { not: SubscriptionStatus.UNSUBSCRIBED } },
    select: { senderId: true },
  });
  const excludedSenderIds = new Set<string>(subs.map((s) => s.senderId));
  excludedSenderIds.add(fromSenderId);
  const excludedArray = Array.from(excludedSenderIds);

  if (!fromSender.category) {
    return { fromSender: { ...fromSender, hasEmbedding }, alternatives: [] };
  }

  const costThreshold = fromSender.costCents ?? null;
  const readFloor =
    fromSender.avgReadSeconds === null
      ? null
      : Math.floor(fromSender.avgReadSeconds * ALTERNATIVES_READ_TIME_FLOOR_RATIO);

  const costClause =
    costThreshold === null || costThreshold === 0
      ? Prisma.sql`(s.cost_cents IS NULL OR s.cost_cents = 0)`
      : Prisma.sql`(s.cost_cents IS NULL OR s.cost_cents < ${costThreshold})`;

  const readClause =
    readFloor === null
      ? Prisma.sql`TRUE`
      : Prisma.sql`(s.avg_read_seconds IS NULL OR s.avg_read_seconds >= ${readFloor})`;

  const excludeClause =
    excludedArray.length === 0
      ? Prisma.sql`TRUE`
      : Prisma.sql`s.id NOT IN (${Prisma.join(excludedArray)})`;

  const orderClause = hasEmbedding
    ? Prisma.sql`
        CASE WHEN s.embedding IS NULL THEN 1 ELSE 0 END ASC,
        s.embedding <=> (SELECT embedding FROM newsletter_senders WHERE id = ${fromSenderId}) ASC NULLS LAST,
        s.avg_read_seconds DESC NULLS LAST
      `
    : Prisma.sql`s.avg_read_seconds DESC NULLS LAST`;

  const distanceSelect = hasEmbedding
    ? Prisma.sql`(s.embedding <=> (SELECT embedding FROM newsletter_senders WHERE id = ${fromSenderId})) AS distance`
    : Prisma.sql`NULL::float AS distance`;

  const rows = await prisma.$queryRaw<CandidateRow[]>(Prisma.sql`
    SELECT
      s.id,
      s.from_name,
      s.from_email,
      s.domain,
      s.category,
      s.cost_cents,
      s.avg_read_seconds,
      ${distanceSelect}
    FROM newsletter_senders s
    WHERE s.category = ${fromSender.category}
      AND ${costClause}
      AND ${readClause}
      AND ${excludeClause}
    ORDER BY ${orderClause}
    LIMIT ${limit}
  `);

  const alternatives: AlternativeSender[] = rows.map((r) => ({
    id: r.id,
    fromName: r.from_name,
    fromEmail: r.from_email,
    domain: r.domain,
    category: r.category,
    costCents: r.cost_cents,
    avgReadSeconds: r.avg_read_seconds,
    similarityScore: r.distance === null ? 0 : Math.max(0, 1 - r.distance),
  }));

  return {
    fromSender: { ...fromSender, hasEmbedding },
    alternatives,
  };
}

/**
 * Atomically: marks the user's subscription to `fromSenderId` as
 * UNSUBSCRIBED, ACTIVE-upserts a subscription to `toSenderId`, and logs
 * an AlternativeSwapEvent with outcome SWAPPED. Returns null if the user
 * had no active subscription to swap from.
 */
export async function executeSwap(
  deps: AlternativesDependencies,
  userId: string,
  args: { fromSenderId: string; toSenderId: string },
): Promise<{ unsubscribedId: string; subscribedId: string } | null> {
  return deps.prisma.$transaction(async (tx) => {
    const existing = await tx.subscription.findUnique({
      where: { userId_senderId: { userId, senderId: args.fromSenderId } },
    });
    if (!existing || existing.status === SubscriptionStatus.UNSUBSCRIBED) {
      return null;
    }

    await tx.subscription.update({
      where: { id: existing.id },
      data: { status: SubscriptionStatus.UNSUBSCRIBED },
    });

    const created = await tx.subscription.upsert({
      where: { userId_senderId: { userId, senderId: args.toSenderId } },
      create: {
        userId,
        senderId: args.toSenderId,
        status: SubscriptionStatus.ACTIVE,
      },
      update: { status: SubscriptionStatus.ACTIVE },
    });

    await tx.alternativeSwapEvent.create({
      data: {
        userId,
        fromSenderId: args.fromSenderId,
        toSenderId: args.toSenderId,
        outcome: AlternativeOutcome.SWAPPED,
      },
    });

    return { unsubscribedId: existing.id, subscribedId: created.id };
  });
}

/**
 * Records that the user closed the alternatives dialog. `outcome`
 * distinguishes the two no-swap exits: DISMISSED (closed without
 * unsubscribing) versus UNSUBSCRIBED (unsubscribed from the current
 * sender but didn't pick an alternative).
 */
export async function recordDialogOutcome(
  deps: AlternativesDependencies,
  userId: string,
  args: {
    fromSenderId: string;
    outcome: typeof AlternativeOutcome.DISMISSED | typeof AlternativeOutcome.UNSUBSCRIBED;
  },
): Promise<void> {
  await deps.prisma.alternativeSwapEvent.create({
    data: {
      userId,
      fromSenderId: args.fromSenderId,
      toSenderId: null,
      outcome: args.outcome,
    },
  });
}
