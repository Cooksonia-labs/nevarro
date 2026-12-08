/**
 * Stack Review — wire types for the "what's happening" panel.
 *
 * Mirrors `apps/api/src/services/stack-review/types.ts`. The client methods live
 * in `client.ts` (they need the configured baseUrl + auth); these types live here
 * so web, mobile, and tests share one source of truth.
 *
 * Both endpoints return 503 while no AI provider is configured on the API —
 * either it has no credential or `AI_ENABLED=false` — so every consumer must
 * treat "unavailable" as an ordinary state and render nothing, not as an error
 * worth surfacing. Which vendor eventually answers is a server-side concern
 * (`AI_PROVIDER`); nothing on the client should ever branch on it.
 */

/** How a topic moved against the previous week. First review → everything is `new`. */
export type TopicTrend = 'new' | 'rising' | 'steady' | 'falling';

/** One trending-topic chip. Counts are computed server-side from the citations. */
export interface ReviewTopic {
  label: string;
  trend: TopicTrend;
  /** Indices into `citations` — the editions behind this chip. */
  sourceIndices: number[];
  mentions: number;
  newsletterCount: number;
}

/**
 * An edition a review is grounded on. `origin` matters to the reader: `library`
 * is an edition they actually receive; `catalog` is public discovery data for a
 * newsletter in the stack they don't subscribe to.
 */
export interface ReviewCitation {
  issueId: string;
  subject: string;
  senderId: string;
  senderName: string;
  domain: string;
  snippet: string;
  origin: 'library' | 'catalog';
  receivedAt?: string;
  url?: string;
}

/** One stack's review for the current week. */
export interface StackReview {
  stackId: string;
  windowStart: string;
  topics: ReviewTopic[];
  narrative: string;
  citations: ReviewCitation[];
  editionCount: number;
  generatedAt: string;
}

/** A rollup chip — same as a topic chip, plus which stacks it spans. */
export interface RollupTopic extends ReviewTopic {
  stackCount: number;
  stackTitles: string[];
}

/** The cross-stack panel atop the Stacks space. */
export interface StacksRollup {
  windowStart: string;
  topics: RollupTopic[];
  narrative: string;
  stackCount: number;
  editionCount: number;
  generatedAt: string | null;
}

/** True when a review has nothing to show and the panel should stay hidden. */
export function isReviewEmpty(review: Pick<StackReview, 'topics'> | undefined | null): boolean {
  return !review || review.topics.length === 0;
}
