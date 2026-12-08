import { Prisma, type PrismaClient, InboxPickVerdict } from '@prisma/client';
import type { InboxSuggestion, InboxTopPick } from '../schemas/inbox.js';
import {
  buildIssueListItems,
  IssueNotFoundError,
  notMutedWhere,
  readableEditionWhere,
} from './issues-service.js';
import { type AffinityEvent, applyFeedback, buildAffinity } from './taste/affinity.js';
import { type CandidateIssue, type ScoredPick, rankInbox } from './taste/score-inbox.js';

export interface TasteDependencies {
  prisma: PrismaClient;
}

/** How many recent events / candidate issues to consider — bounds the work. */
const EVENT_WINDOW = 500;
const CANDIDATE_WINDOW = 150;
/** Default page size for the inbox "Suggestions" list. */
const DEFAULT_SUGGESTION_LIMIT = 25;

interface UnreadCandidate {
  id: string;
  subject: string;
  receivedAt: Date;
  senderId: string;
}

interface RankedInbox {
  /** All unread candidates, ordered best-first by the blended taste score. */
  ranked: ScoredPick[];
  candidateById: Map<string, UnreadCandidate>;
  senderNameById: Map<string, string>;
  senderDomainById: Map<string, string>;
}

/**
 * The shared taste ranking that backs both the single "Top pick" and the
 * browsable "Suggestions" list: the user's unread inbox issues ordered by the
 * blended CF-vector + realtime-affinity + recency score. Returns empty rankings
 * (rather than throwing) when there's no inbox to rank.
 */
async function rankUnreadInbox(deps: TasteDependencies, userId: string): Promise<RankedInbox> {
  const empty: RankedInbox = {
    ranked: [],
    candidateById: new Map(),
    senderNameById: new Map(),
    senderDomainById: new Map(),
  };
  const { prisma } = deps;

  const subscriptions = await prisma.subscription.findMany({
    where: { userId, status: { not: 'UNSUBSCRIBED' } },
    select: {
      senderId: true,
      sender: { select: { fromName: true, domain: true, category: true } },
    },
  });
  if (subscriptions.length === 0) return empty;

  const senderIds = subscriptions.map((s) => s.senderId);
  const senderById = new Map(subscriptions.map((s) => [s.senderId, s.sender]));

  // Unread candidates: issues from subscribed senders with no events from this user.
  const unread = await prisma.newsletterIssue.findMany({
    where: {
      senderId: { in: senderIds },
      events: { none: { userId } },
      ...readableEditionWhere(userId),
      // Top pick is the most prominent thing the inbox recommends; a muted
      // variant surfacing here would be the one place it still reaches a reader.
      ...notMutedWhere(),
    },
    orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
    take: CANDIDATE_WINDOW,
    select: { id: true, subject: true, receivedAt: true, senderId: true },
  });
  if (unread.length === 0) return empty;

  // Realtime affinity from the user's recent reading events.
  const events = await prisma.userIssueEvent.findMany({
    where: { userId },
    orderBy: { occurredAt: 'desc' },
    take: EVENT_WINDOW,
    select: {
      eventType: true,
      readingSeconds: true,
      issue: { select: { senderId: true, sender: { select: { category: true } } } },
    },
  });
  const affinityEvents: AffinityEvent[] = events.map((e) => ({
    senderId: e.issue.senderId,
    category: e.issue.sender.category,
    eventType: e.eventType,
    readingSeconds: e.readingSeconds,
  }));
  const affinity = buildAffinity(affinityEvents);

  // Explicit Top-pick feedback: DISMISS hides the issue; UP/DOWN nudge sender taste.
  const feedback = await prisma.inboxPickFeedback.findMany({
    where: { userId },
    select: { issueId: true, verdict: true, issue: { select: { senderId: true } } },
  });
  // Any feedback (up / down / dismiss) means the user has acted on that pick,
  // so it's excluded from future picks — the card always advances. Up/down
  // additionally nudge the sender's taste weight.
  const dismissedIssueIds = new Set<string>();
  const verdictNudges: Array<{ senderId: string; verdict: 'up' | 'down' }> = [];
  for (const f of feedback) {
    dismissedIssueIds.add(f.issueId);
    if (f.verdict === InboxPickVerdict.UP)
      verdictNudges.push({ senderId: f.issue.senderId, verdict: 'up' });
    else if (f.verdict === InboxPickVerdict.DOWN)
      verdictNudges.push({ senderId: f.issue.senderId, verdict: 'down' });
  }
  applyFeedback(affinity, verdictNudges);

  const cfBySender = await loadCfSimilarity(prisma, userId, senderIds);

  const candidates: CandidateIssue[] = unread.map((issue) => ({
    issueId: issue.id,
    senderId: issue.senderId,
    senderName: senderById.get(issue.senderId)?.fromName ?? '',
    category: senderById.get(issue.senderId)?.category ?? null,
    receivedAtMs: issue.receivedAt.getTime(),
  }));

  return {
    ranked: rankInbox(candidates, { affinity, cfBySender, dismissedIssueIds }),
    candidateById: new Map(unread.map((issue) => [issue.id, issue])),
    senderNameById: new Map(senderIds.map((id) => [id, senderById.get(id)?.fromName ?? ''])),
    senderDomainById: new Map(senderIds.map((id) => [id, senderById.get(id)?.domain ?? ''])),
  };
}

/**
 * The shared taste model surfaced in the inbox: picks the single unread issue
 * the user is most likely to want, blending the nightly CF interaction vector
 * with realtime reading affinity. Returns `null` when there's no inbox or no
 * taste signal yet (cold start) rather than guessing.
 */
export async function getTopPick(
  deps: TasteDependencies,
  userId: string,
): Promise<InboxTopPick | null> {
  const { ranked, candidateById, senderNameById, senderDomainById } = await rankUnreadInbox(
    deps,
    userId,
  );
  const top = ranked[0];
  // Cold start: don't show a pick with no taste backing it.
  if (!top || !top.hasSignal) return null;

  const issue = candidateById.get(top.issueId);
  return {
    issueId: top.issueId,
    subject: issue?.subject ?? '',
    reason: top.reason,
    score: top.score,
    sender: {
      id: top.senderId,
      fromName: senderNameById.get(top.senderId) ?? '',
      domain: senderDomainById.get(top.senderId) ?? '',
    },
  };
}

/**
 * The browsable "Suggestions" tab: the top-scoring unread issues the taste model
 * actually backs (a signal-bearing pick, not just something recent), ordered
 * best-first and serialized as full inbox rows plus the per-issue "why". Returns
 * an empty list on cold start / empty inbox.
 */
export async function getSuggestions(
  deps: TasteDependencies,
  userId: string,
  limit: number = DEFAULT_SUGGESTION_LIMIT,
): Promise<InboxSuggestion[]> {
  const { ranked } = await rankUnreadInbox(deps, userId);
  const picks = ranked.filter((r) => r.hasSignal).slice(0, Math.max(1, limit));
  if (picks.length === 0) return [];

  const reasonById = new Map(picks.map((p) => [p.issueId, p.reason]));
  const items = await buildIssueListItems(
    deps,
    userId,
    picks.map((p) => p.issueId),
  );
  return items.map((item) => ({ ...item, reason: reasonById.get(item.id) ?? '' }));
}

/**
 * cosine(user interaction vector, sender embedding) per candidate sender, via
 * pgvector. Returns an empty map when the user has no nightly vector yet
 * (the CF matrix hasn't included them) — the realtime layer carries the pick.
 */
async function loadCfSimilarity(
  prisma: PrismaClient,
  userId: string,
  senderIds: string[],
): Promise<Map<string, number>> {
  if (senderIds.length === 0) return new Map();
  const rows = await prisma.$queryRaw<{ sender_id: string; sim: number }[]>(Prisma.sql`
    SELECT s.id AS sender_id,
           1 - (s.embedding <=> u.vector) AS sim
    FROM newsletter_senders s
    CROSS JOIN user_interaction_vectors u
    WHERE u.user_id = ${userId}
      AND s.id IN (${Prisma.join(senderIds)})
      AND s.embedding IS NOT NULL
  `);
  const map = new Map<string, number>();
  for (const row of rows) {
    if (row.sim != null && Number.isFinite(row.sim)) map.set(row.sender_id, Math.max(0, row.sim));
  }
  return map;
}

export async function recordTopPickFeedback(
  deps: TasteDependencies,
  userId: string,
  issueId: string,
  verdict: 'up' | 'down' | 'dismiss',
): Promise<void> {
  const value =
    verdict === 'up'
      ? InboxPickVerdict.UP
      : verdict === 'down'
        ? InboxPickVerdict.DOWN
        : InboxPickVerdict.DISMISS;
  // Every sibling endpoint gates an `issueId` from the request; this one did
  // not, so it upserted against any id in the database. No read leak, but a
  // valid id returned 204 where an unknown one 500'd on the FK — a free
  // existence oracle for NewsletterIssue.id, and an inconsistency the next
  // reader of this file would reasonably copy.
  const readable = await deps.prisma.newsletterIssue.findFirst({
    where: { id: issueId, ...readableEditionWhere(userId) },
    select: { id: true },
  });
  if (!readable) throw new IssueNotFoundError();

  await deps.prisma.inboxPickFeedback.upsert({
    where: { userId_issueId: { userId, issueId } },
    create: { userId, issueId, verdict: value },
    update: { verdict: value },
  });
}
