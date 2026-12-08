import type { PrismaClient } from '@prisma/client';
import { readableEditionWhere } from '../issues-service.js';
import { clusterInsights } from './cluster.js';

/**
 * The read side of insights: what a given user's intelligence feed contains.
 *
 * Access is **two** conditions, not one: a subscription to the sender, *and*
 * `readableEditionWhere` — the F-1 predicate that keeps one reader's
 * personalized copy out of another's box.
 *
 * This comment used to say "an issue row is global, so a subscription to its
 * sender is the gate", which was the rule before F-1 added `deliveredToUserId`.
 * An issue row is no longer necessarily global, and the subscription gate alone
 * returned the headline, summary, key points, entities, action items and
 * subject line of another reader's personalized edition to anyone subscribed to
 * the same publication. Pinned by `tests/sealed-box-insights-and-ask.test.js`.
 */

export interface FeedDeps {
  prisma: PrismaClient;
}

export interface IntelligenceItem {
  issueId: string;
  headline: string;
  summary: string;
  keyPoints: string[];
  entities: string[];
  actionItems: string[];
  category: string | null;
  importanceScore: number;
  subject: string;
  senderName: string;
  senderDomain: string;
  receivedAt: string;
  readTimeSeconds: number | null;
}

/**
 * One story: the edition that leads it, plus any others covering the same thing.
 *
 * `senderCount` counts distinct newsletter *domains*, not sender rows — one
 * publication can own several (Morning Brew owns two in production), and the UI
 * only claims "covered by N newsletters" when N genuinely exceeds one.
 */
export interface IntelligenceStory {
  lead: IntelligenceItem;
  /** Other editions on the same story, most important first. Usually empty. */
  alsoIn: IntelligenceItem[];
  senderCount: number;
}

export interface IntelligenceFeed {
  /**
   * Grouped view — what the UI renders.
   *
   * `items` is kept alongside it deliberately. The two are shipped by separate
   * Railway services, so during a rollover an older web bundle can be talking
   * to a newer API; leaving the flat list in place means that window degrades
   * to the previous behaviour instead of an empty feed.
   */
  stories: IntelligenceStory[];
  items: IntelligenceItem[];
  /** False when the pipeline is switched off — the UI shows a first-run state. */
  configured: boolean;
  /**
   * The rolling window the feed covers, in hours. Sent so the empty state can
   * name the actual rule instead of hardcoding a number that drifts the moment
   * `DEFAULT_WINDOW_HOURS` changes — an empty feed is usually the window, not a
   * fault, and saying which is the difference between honest and broken-looking.
   */
  windowHours: number;
}

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;
/** How far back "today's intelligence" reaches when no date is given. */
export const DEFAULT_WINDOW_HOURS = 36;

export interface ListIntelligenceQuery {
  limit?: number | undefined;
  minImportance?: number | undefined;
  /** ISO date; defaults to a rolling window ending now. */
  since?: Date | undefined;
}

/**
 * How much a matching interest lifts a story.
 *
 * Deliberately smaller than a point of importance, so personalization
 * *re-orders comparable stories* rather than floating a trivial item about a
 * favourite topic above a major one. A reader who picked "finance" should see
 * the finance story first among equals, not instead of the news.
 */
const INTEREST_BOOST = 0.5;

/**
 * Personalized ranking, and the only place personalization can honestly live.
 *
 * `IssueInsight` rows are **global** — one per edition, shared by every
 * subscriber — so personalizing the generated text would either write one
 * reader's context into a row everyone reads, or require a generation per user.
 * Ranking is per-user by construction, costs nothing, and needs no model call.
 */
export function rankStories(
  stories: IntelligenceStory[],
  interests: string[],
): IntelligenceStory[] {
  const wanted = new Set(interests.map((i) => i.toLowerCase()));
  const scoreOf = (st: IntelligenceStory): number => {
    const base = st.lead.importanceScore;
    const category = st.lead.category?.toLowerCase();
    const matches = category !== undefined && wanted.has(category);
    return base + (matches ? INTEREST_BOOST : 0);
  };
  return [...stories].sort(
    (a, b) => scoreOf(b) - scoreOf(a) || b.lead.receivedAt.localeCompare(a.lead.receivedAt),
  );
}

/**
 * The reader's stories for the window, most relevant first.
 *
 * Clustering has to see the **whole window**, not a page of it: `take: limit`
 * before grouping would slice the window mid-story and leave a second edition
 * of something stranded on page two, so the duplicate the grouping exists to
 * collapse would survive. Fetch the window up to `MAX_LIMIT`, cluster, then cut
 * to `limit` stories.
 */
export async function listIntelligenceStories(
  deps: FeedDeps,
  userId: string,
  query: ListIntelligenceQuery = {},
): Promise<IntelligenceStory[]> {
  const limit = Math.min(Math.max(query.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT);
  const items = await listIntelligence(deps, userId, { ...query, limit: MAX_LIMIT });
  if (items.length === 0) return [];

  const interests = (
    await deps.prisma.user.findUnique({ where: { id: userId }, select: { interests: true } })
  )?.interests;

  const stories = clusterInsights(items).map((c) => ({
    lead: c.lead,
    alsoIn: c.members.filter((m) => m !== c.lead),
    senderCount: c.senderCount,
  }));

  return rankStories(stories, interests ?? []).slice(0, limit);
}

export async function listIntelligence(
  deps: FeedDeps,
  userId: string,
  query: ListIntelligenceQuery = {},
): Promise<IntelligenceItem[]> {
  const limit = Math.min(Math.max(query.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT);
  const since = query.since ?? new Date(Date.now() - DEFAULT_WINDOW_HOURS * 60 * 60 * 1000);

  // Scope by subscription the same way `listIssues` does — the gate is which
  // senders this user follows, not which insights exist.
  const subscriptions = await deps.prisma.subscription.findMany({
    where: { userId, status: 'ACTIVE' },
    select: { senderId: true },
  });
  if (subscriptions.length === 0) return [];

  const rows = await deps.prisma.issueInsight.findMany({
    where: {
      status: 'READY',
      ...(query.minImportance !== undefined
        ? { importanceScore: { gte: query.minImportance } }
        : {}),
      issue: {
        senderId: { in: subscriptions.map((s) => s.senderId) },
        receivedAt: { gte: since },
        // Spread into the `where`, never filtered after the fetch: a post-fetch
        // filter still loads the row and still paginates against it.
        ...readableEditionWhere(userId),
      },
    },
    // Importance first — the point of the surface is "what matters", not "what's
    // newest"; recency breaks ties.
    orderBy: [{ importanceScore: 'desc' }, { issue: { receivedAt: 'desc' } }],
    take: limit,
    select: {
      issueId: true,
      headline: true,
      summary: true,
      keyPoints: true,
      entities: true,
      actionItems: true,
      category: true,
      importanceScore: true,
      issue: {
        select: {
          subject: true,
          receivedAt: true,
          readTimeSeconds: true,
          sender: { select: { fromName: true, domain: true } },
        },
      },
    },
  });

  return rows.map((row) => ({
    issueId: row.issueId,
    headline: row.headline ?? row.issue.subject,
    summary: row.summary,
    keyPoints: row.keyPoints,
    entities: row.entities,
    actionItems: row.actionItems,
    category: row.category,
    importanceScore: row.importanceScore ?? 0,
    subject: row.issue.subject,
    senderName: row.issue.sender.fromName,
    senderDomain: row.issue.sender.domain,
    receivedAt: row.issue.receivedAt.toISOString(),
    readTimeSeconds: row.issue.readTimeSeconds,
  }));
}

export class InsightNotFoundError extends Error {
  constructor(message = 'Insight not found') {
    super(message);
    this.name = 'InsightNotFoundError';
  }
}

/**
 * One edition's insight.
 *
 * Reuses the existing access gate verbatim: load the global issue, then require
 * a subscription to its sender, and throw the *same* error either way so a
 * non-subscriber can't tell "no such edition" from "not yours".
 */
export async function getInsightForIssue(
  deps: FeedDeps,
  userId: string,
  issueId: string,
): Promise<IntelligenceItem> {
  // `findFirst`, not `findUnique`: the predicate is an extra condition and
  // `findUnique` accepts only the unique key. Same reason `getIssueDetail` uses
  // one. A miss is `InsightNotFoundError` — 404, never 403, so the response
  // does not confirm the id exists.
  const issue = await deps.prisma.newsletterIssue.findFirst({
    where: { id: issueId, ...readableEditionWhere(userId) },
    select: {
      id: true,
      senderId: true,
      subject: true,
      receivedAt: true,
      readTimeSeconds: true,
      sender: { select: { fromName: true, domain: true } },
      insight: {
        select: {
          status: true,
          headline: true,
          summary: true,
          keyPoints: true,
          entities: true,
          actionItems: true,
          category: true,
          importanceScore: true,
        },
      },
    },
  });
  if (!issue) throw new InsightNotFoundError();

  const subscription = await deps.prisma.subscription.findUnique({
    where: { userId_senderId: { userId, senderId: issue.senderId } },
    select: { userId: true },
  });
  if (!subscription) throw new InsightNotFoundError();

  const insight = issue.insight;
  if (!insight || insight.status !== 'READY') throw new InsightNotFoundError();

  return {
    issueId: issue.id,
    headline: insight.headline ?? issue.subject,
    summary: insight.summary,
    keyPoints: insight.keyPoints,
    entities: insight.entities,
    actionItems: insight.actionItems,
    category: insight.category,
    importanceScore: insight.importanceScore ?? 0,
    subject: issue.subject,
    senderName: issue.sender.fromName,
    senderDomain: issue.sender.domain,
    receivedAt: issue.receivedAt.toISOString(),
    readTimeSeconds: issue.readTimeSeconds,
  };
}
