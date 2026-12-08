import { type PrismaClient, type RecommenderVariant } from '@prisma/client';
import { cfCandidatesForUser, popularSenders, type CandidateSender } from './cf-engine.js';
import { type AffinityEvent, buildAffinity } from '../taste/affinity.js';
import { listEditorialPicks } from './editorial.js';
import { DEFAULT_RECS_LIMIT, EDITORIAL_INTERVAL, VARIANT_WEIGHTS } from './constants.js';
import { NO_TRENDS, type TrendScores, trendScoreFor } from './trends.js';

export interface RankerDependencies {
  prisma: PrismaClient;
  /**
   * The current trend scores. Injected rather than fetched here so the ranker
   * stays pure of I/O it doesn't own, and so every test is deterministic without
   * stubbing `fetch`. Omitted means no trend signal at all, which scores zero —
   * the correct default for a caller that hasn't opted in.
   */
  trends?: TrendScores;
}

export interface SenderSummary {
  id: string;
  fromName: string;
  fromEmail: string;
  domain: string;
  category: string | null;
}

export interface Recommendation {
  senderId: string;
  sender: SenderSummary;
  isEditorial: boolean;
  editorialBlurb: string | null;
  score: number;
  components: {
    cf: number;
    content: number;
    editorial: number;
    /**
     * Normalised global popularity (0..1). Non-zero only for cold-start
     * backfill picks — the signal the Discover UI uses to label them
     * "Popular" rather than an algorithmic/editorial reason.
     */
    popularity: number;
    /**
     * How trending the candidate's category is right now (0..1), from
     * `trends.ts`. Zero whenever the trend digest is missing, stale, or simply
     * has nothing for this category — so a dead feed reads as "no trend
     * contribution", never as a boost.
     */
    trend: number;
  };
}

export interface UserContext {
  subscribedSenderIds: Set<string>;
  subscribedCategories: Set<string>;
  downVotedSenderIds: Set<string>;
  /** Topics the user declared at onboarding (lowercase category slugs). */
  declaredCategories: Set<string>;
  /** Engagement-weighted category taste (normalized 0..1) from real reading. */
  categoryAffinity: Map<string, number>;
  variant: RecommenderVariant;
}

async function loadUserContext(deps: RankerDependencies, userId: string): Promise<UserContext> {
  const [user, subs, feedback, events] = await Promise.all([
    deps.prisma.user.findUnique({
      where: { id: userId },
      select: { recommenderVariant: true, interests: true },
    }),
    deps.prisma.subscription.findMany({
      where: { userId, status: { not: 'UNSUBSCRIBED' } },
      select: { senderId: true, sender: { select: { category: true } } },
    }),
    deps.prisma.recommendationFeedback.findMany({
      where: { userId, signal: 'DOWN' },
      select: { senderId: true },
    }),
    deps.prisma.userIssueEvent.findMany({
      where: { userId },
      orderBy: { occurredAt: 'desc' },
      take: 500,
      select: {
        eventType: true,
        readingSeconds: true,
        issue: { select: { senderId: true, sender: { select: { category: true } } } },
      },
    }),
  ]);

  const subscribedSenderIds = new Set(subs.map((s) => s.senderId));
  const subscribedCategories = new Set<string>();
  for (const s of subs) {
    if (s.sender.category) subscribedCategories.add(s.sender.category);
  }
  const downVotedSenderIds = new Set(feedback.map((f) => f.senderId));

  // Shared taste model: engagement-weighted category affinity from real reading,
  // normalized so the strongest category is 1.0.
  const byCategory = buildAffinity(
    events.map(
      (e): AffinityEvent => ({
        senderId: e.issue.senderId,
        category: e.issue.sender.category,
        eventType: e.eventType,
        readingSeconds: e.readingSeconds,
      }),
    ),
  ).byCategory;
  let maxCategory = 0;
  for (const v of byCategory.values()) if (v > maxCategory) maxCategory = v;
  const categoryAffinity = new Map<string, number>();
  if (maxCategory > 0) {
    for (const [k, v] of byCategory) categoryAffinity.set(k, v / maxCategory);
  }

  return {
    subscribedSenderIds,
    subscribedCategories,
    downVotedSenderIds,
    declaredCategories: new Set(user?.interests ?? []),
    categoryAffinity,
    variant: user?.recommenderVariant ?? 'CONTROL',
  };
}

/**
 * Content-based score driven by the shared taste model: how much the user
 * actually *reads* the candidate's category (engagement-weighted, 0..1), with a
 * floor for categories the user signalled interest in without reading yet — a
 * topic they picked at onboarding (0.6) or a category they merely subscribe to
 * (0.5). So a category you devour outranks a declared interest, which outranks a
 * passive subscription. 0 when the category is unknown.
 */
export function contentScoreFor(candidate: SenderSummary, ctx: UserContext): number {
  if (!candidate.category) return 0;
  const engaged = ctx.categoryAffinity.get(candidate.category) ?? 0;
  const declared = ctx.declaredCategories.has(candidate.category) ? 0.6 : 0;
  const subscribed = ctx.subscribedCategories.has(candidate.category) ? 0.5 : 0;
  return Math.max(engaged, declared, subscribed);
}

function normaliseCfScores(candidates: CandidateSender[]): Map<string, number> {
  const out = new Map<string, number>();
  if (candidates.length === 0) return out;
  let max = 0;
  for (const c of candidates) if (c.score > max) max = c.score;
  if (max === 0) {
    for (const c of candidates) out.set(c.senderId, 0);
    return out;
  }
  for (const c of candidates) out.set(c.senderId, c.score / max);
  return out;
}

/**
 * Produces the user's recommendation feed: a hybrid of CF, content,
 * and editorial signals, interleaved so one editorial pick lands
 * every `EDITORIAL_INTERVAL` algorithmic picks (the spec's "1 per 4").
 *
 * Excludes senders the user already subscribes to and any sender the
 * user has DOWN-voted in the feedback loop.
 */
export async function buildRecommendations(
  deps: RankerDependencies,
  userId: string,
  opts: { limit?: number; onboarding?: boolean } = {},
): Promise<Recommendation[]> {
  const limit = opts.limit ?? DEFAULT_RECS_LIMIT;
  const onboarding = opts.onboarding ?? false;
  const ctx = await loadUserContext(deps, userId);
  const weights = VARIANT_WEIGHTS[ctx.variant];
  const trends = deps.trends ?? NO_TRENDS;

  const [cfCandidates, editorialPicks] = await Promise.all([
    cfCandidatesForUser({ prisma: deps.prisma }, userId, {
      candidateLimit: limit * 4,
    }),
    listEditorialPicks({ prisma: deps.prisma }, { onlyActive: true }),
  ]);

  const editorialBySenderId = new Map(editorialPicks.map((p) => [p.senderId, p]));

  const candidateSenderIds = new Set<string>(cfCandidates.map((c) => c.senderId));
  for (const pick of editorialPicks) candidateSenderIds.add(pick.senderId);

  // Pure cold start: no CF neighbours and no editorial picks. Skip straight to
  // the popularity backfill so the feed still isn't empty.
  if (candidateSenderIds.size === 0) {
    return backfillWithPopular(deps, ctx, weights, [], limit, trends);
  }

  const senders = await deps.prisma.newsletterSender.findMany({
    where: { id: { in: Array.from(candidateSenderIds) } },
    select: {
      id: true,
      fromName: true,
      fromEmail: true,
      domain: true,
      category: true,
    },
  });
  const senderById = new Map(senders.map((s) => [s.id, s]));

  const cfScoreById = normaliseCfScores(cfCandidates);

  const algorithmic: Recommendation[] = [];
  for (const cand of cfCandidates) {
    if (ctx.subscribedSenderIds.has(cand.senderId)) continue;
    if (ctx.downVotedSenderIds.has(cand.senderId)) continue;
    if (editorialBySenderId.has(cand.senderId)) continue;
    const sender = senderById.get(cand.senderId);
    if (!sender) continue;
    const cfScore = cfScoreById.get(cand.senderId) ?? 0;
    const contentScore = contentScoreFor(sender, ctx);
    const editorialBoost = 0;
    const trendScore = trendScoreFor(sender, trends);
    const score =
      weights.cf * cfScore +
      weights.content * contentScore +
      weights.editorial * editorialBoost +
      weights.trend * trendScore;
    algorithmic.push({
      senderId: cand.senderId,
      sender,
      isEditorial: false,
      editorialBlurb: null,
      score,
      components: {
        cf: cfScore,
        content: contentScore,
        editorial: editorialBoost,
        popularity: 0,
        trend: trendScore,
      },
    });
  }
  algorithmic.sort((a, b) => b.score - a.score);

  const editorial: Recommendation[] = [];
  for (const pick of editorialPicks) {
    if (ctx.subscribedSenderIds.has(pick.senderId)) continue;
    if (ctx.downVotedSenderIds.has(pick.senderId)) continue;
    const sender = senderById.get(pick.senderId);
    if (!sender) continue;
    const cfScore = cfScoreById.get(pick.senderId) ?? 0;
    const contentScore = contentScoreFor(sender, ctx);
    const editorialBoost = 1;
    const trendScore = trendScoreFor(sender, trends);
    const score =
      weights.cf * cfScore +
      weights.content * contentScore +
      weights.editorial * editorialBoost +
      weights.trend * trendScore;
    editorial.push({
      senderId: pick.senderId,
      sender,
      isEditorial: true,
      editorialBlurb: pick.blurb,
      score,
      components: {
        cf: cfScore,
        content: contentScore,
        editorial: editorialBoost,
        popularity: 0,
        trend: trendScore,
      },
    });
  }

  // First-run onboarding leads with the curated editor's picks (the closest
  // thing to "known-good starters" for a user with no reading signal yet),
  // then fills with algorithmic candidates. The returning-user feed keeps the
  // interleaved cadence.
  const base = onboarding
    ? [...editorial, ...algorithmic].slice(0, limit)
    : interleave(algorithmic, editorial, limit, EDITORIAL_INTERVAL);

  // Guarantee the Discover feed is never empty: when CF + editorial can't fill
  // the feed (cold-start users, or a deployment with no editorial picks), top
  // it up with globally popular senders, biased toward the categories the user
  // already reads. So a brand-new account always has something to discover.
  if (base.length >= limit) return base;
  return backfillWithPopular(deps, ctx, weights, base, limit, trends);
}

/**
 * Tops up a thin feed with globally popular senders the user doesn't already
 * subscribe to. Each backfill pick is still scored through the shared
 * `contentScoreFor`, so a category the user actually reads outranks one they've
 * never touched; raw popularity is only the tiebreak. Guarantees the feed is
 * never empty as long as at least one recommendable sender exists.
 */
async function backfillWithPopular(
  deps: RankerDependencies,
  ctx: UserContext,
  weights: (typeof VARIANT_WEIGHTS)[RecommenderVariant],
  base: Recommendation[],
  limit: number,
  trends: TrendScores = NO_TRENDS,
): Promise<Recommendation[]> {
  const exclude = new Set<string>(base.map((r) => r.senderId));
  for (const id of ctx.subscribedSenderIds) exclude.add(id);
  for (const id of ctx.downVotedSenderIds) exclude.add(id);

  const need = limit - base.length;
  const popular = await popularSenders(deps, {
    excludeSenderIds: exclude,
    limit: need * 3,
  });
  if (popular.length === 0) return base;

  const senders = await deps.prisma.newsletterSender.findMany({
    where: { id: { in: popular.map((p) => p.senderId) } },
    select: { id: true, fromName: true, fromEmail: true, domain: true, category: true },
  });
  const senderById = new Map(senders.map((s) => [s.id, s]));
  const maxSubs = Math.max(1, ...popular.map((p) => p.subscriberCount));

  const backfill: Recommendation[] = [];
  for (const p of popular) {
    const sender = senderById.get(p.senderId);
    if (!sender) continue;
    const contentScore = contentScoreFor(sender, ctx);
    const trendScore = trendScoreFor(sender, trends);
    // Floor above 0 so the UI can always tell a popularity pick from an
    // algorithmic one, even in a system with no subscriptions yet.
    const popularity = Math.max(p.subscriberCount / maxSubs, 0.01);
    backfill.push({
      senderId: p.senderId,
      sender,
      isEditorial: false,
      editorialBlurb: null,
      // The backfill is where the trend signal matters most: it is the list a
      // one-user install actually sees, because CF has no neighbours to offer
      // and every candidate here has the same near-flat popularity.
      score: weights.content * contentScore + weights.trend * trendScore + 0.1 * popularity,
      components: { cf: 0, content: contentScore, editorial: 0, popularity, trend: trendScore },
    });
  }
  backfill.sort((a, b) => b.score - a.score);

  return [...base, ...backfill].slice(0, limit);
}

/**
 * Interleaves editorial picks into the algorithmic feed every `interval`
 * slots: positions interval-1, 2*interval-1, ... are editorial when
 * available. Editorials past the editorial pool drop back to algorithmic.
 */
export function interleave(
  algorithmic: Recommendation[],
  editorial: Recommendation[],
  limit: number,
  interval: number,
): Recommendation[] {
  const result: Recommendation[] = [];
  let aIdx = 0;
  let eIdx = 0;
  for (let pos = 0; pos < limit; pos++) {
    const isEditorialSlot = (pos + 1) % interval === 0 && eIdx < editorial.length;
    if (isEditorialSlot) {
      result.push(editorial[eIdx++]!);
      continue;
    }
    if (aIdx < algorithmic.length) {
      result.push(algorithmic[aIdx++]!);
    } else if (eIdx < editorial.length) {
      result.push(editorial[eIdx++]!);
    } else {
      break;
    }
  }
  return result;
}

export async function recordFeedback(
  deps: RankerDependencies,
  userId: string,
  args: { senderId: string; signal: 'UP' | 'DOWN' },
): Promise<void> {
  await deps.prisma.recommendationFeedback.upsert({
    where: { userId_senderId: { userId, senderId: args.senderId } },
    create: { userId, senderId: args.senderId, signal: args.signal },
    update: { signal: args.signal },
  });
}
