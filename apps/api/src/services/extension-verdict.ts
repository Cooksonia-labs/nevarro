import type { NewsletterSender, PrismaClient } from '@prisma/client';

export interface VerdictSignal {
  kind: 'site' | 'mail';
  domain?: string;
  senderEmail?: string;
}

export interface Verdict {
  kind: 'subscribed' | 'new' | 'cheaper' | 'better-value' | 'none';
  newsletter?: { id: string; name: string; domain: string; costCents: number | null };
  alternative?: { id: string; name: string; costCents: number | null; reason: string };
  monthlySavingsCents?: number;
}

export interface VerdictDeps {
  prisma: PrismaClient;
}

/**
 * Resolve a minimal signal (a newsletter's domain, or an open email's sender
 * address) to a value verdict, composing the existing subscription + sender
 * (cost) data. The recommendation-based "better-value" branch is a fast-follow;
 * the spec permits falling through to "new".
 */
export async function computeVerdict(
  deps: VerdictDeps,
  userId: string,
  signal: VerdictSignal,
): Promise<Verdict> {
  const { prisma } = deps;

  const sender = await resolveSender(prisma, signal);
  if (!sender) return { kind: 'none' };

  const newsletter = {
    id: sender.id,
    name: sender.fromName,
    domain: sender.domain,
    costCents: sender.costCents,
  };

  const sub = await prisma.subscription.findFirst({
    where: { userId, senderId: sender.id, status: 'ACTIVE' },
  });
  if (sub) return { kind: 'subscribed', newsletter };

  const cheaper = await findCheaperAlternative(prisma, sender);
  if (cheaper) {
    return {
      kind: 'cheaper',
      newsletter,
      alternative: {
        id: cheaper.id,
        name: cheaper.fromName,
        costCents: cheaper.costCents,
        reason: 'same category, lower cost',
      },
      monthlySavingsCents: (sender.costCents ?? 0) - (cheaper.costCents ?? 0),
    };
  }

  const betterValue = await findBetterValueAlternative(prisma, userId, sender);
  if (betterValue) {
    return {
      kind: 'better-value',
      newsletter,
      alternative: {
        id: betterValue.id,
        name: betterValue.fromName,
        costCents: betterValue.costCents,
        reason: `more widely read in ${sender.category}`,
      },
    };
  }

  return { kind: 'new', newsletter };
}

async function resolveSender(
  prisma: PrismaClient,
  signal: VerdictSignal,
): Promise<NewsletterSender | null> {
  if (signal.kind === 'mail' && signal.senderEmail) {
    return prisma.newsletterSender.findUnique({
      where: { fromEmail: signal.senderEmail.toLowerCase() },
    });
  }
  if (signal.kind === 'site' && signal.domain) {
    return prisma.newsletterSender.findFirst({ where: { domain: signal.domain.toLowerCase() } });
  }
  return null;
}

async function findCheaperAlternative(
  prisma: PrismaClient,
  sender: NewsletterSender,
): Promise<NewsletterSender | null> {
  if (sender.costCents == null || !sender.category) return null;
  return prisma.newsletterSender.findFirst({
    where: {
      id: { not: sender.id },
      category: sender.category,
      costCents: { lt: sender.costCents },
    },
    orderBy: { costCents: 'asc' },
  });
}

/**
 * "Better value for your interests": within the category the user is currently
 * looking at, the same-category newsletter that is **more widely read** (more
 * active subscribers across Nevarro) than the detected one — and no pricier, so
 * it never upsells. Skips ones the user already has. Returns null when nothing
 * is clearly more popular, so the verdict falls through to "new".
 */
async function findBetterValueAlternative(
  prisma: PrismaClient,
  userId: string,
  sender: NewsletterSender,
): Promise<NewsletterSender | null> {
  if (!sender.category) return null;

  const detectedCost = sender.costCents ?? 0;
  const owned = await prisma.subscription.findMany({
    where: { userId, status: 'ACTIVE' },
    select: { senderId: true },
  });
  const ownedIds = new Set(owned.map((s) => s.senderId));

  // Popularity = active-subscriber count per sender in this category.
  const counts = await prisma.subscription.groupBy({
    by: ['senderId'],
    where: { status: 'ACTIVE', sender: { category: sender.category } },
    _count: { senderId: true },
  });
  const popularity = new Map(counts.map((c) => [c.senderId, c._count.senderId]));
  const detectedPopularity = popularity.get(sender.id) ?? 0;

  const candidates = await prisma.newsletterSender.findMany({
    where: { id: { not: sender.id }, category: sender.category },
  });

  let best: NewsletterSender | null = null;
  let bestPopularity = detectedPopularity;
  for (const candidate of candidates) {
    if (ownedIds.has(candidate.id)) continue;
    if ((candidate.costCents ?? 0) > detectedCost) continue; // never upsell
    const pop = popularity.get(candidate.id) ?? 0;
    if (pop > bestPopularity) {
      best = candidate;
      bestPopularity = pop;
    }
  }
  return best;
}
