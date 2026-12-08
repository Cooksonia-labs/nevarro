/**
 * Shared Stack Review domain types.
 *
 * A review answers "what are the newsletters in this stack actually talking
 * about this week" — a handful of trending topics plus one line of narrative,
 * both grounded in real editions and cited.
 */

/**
 * How a topic moved against the previous window.
 *
 *   new     — absent last week
 *   rising  — covered last week too, more of it now
 *   steady  — covered at a similar level
 *   falling — cooling off
 *
 * On the very first review for a stack there is no baseline, so every topic is
 * `new`. That's honest — we genuinely don't know it's rising.
 */
export type TopicTrend = 'new' | 'rising' | 'steady' | 'falling';

export const TOPIC_TRENDS: readonly TopicTrend[] = ['new', 'rising', 'steady', 'falling'];

/** One trending topic chip. */
export interface ReviewTopic {
  /** Short human label, e.g. "on-device AI" or "iPhone 18". */
  label: string;
  trend: TopicTrend;
  /**
   * Indices into the review's `citations`, identifying the editions that
   * discussed this topic. The source of truth for `mentions` and
   * `newsletterCount` — both are derived from this, never taken from the model.
   */
  sourceIndices: number[];
  /** Editions mentioning the topic. Derived from `sourceIndices.length`. */
  mentions: number;
  /** Distinct newsletters mentioning it. Derived from the cited senders. */
  newsletterCount: number;
}

/**
 * An edition a review is grounded on. `origin` records how we got it, because it
 * changes what the reader is being shown: `library` is an edition they actually
 * receive, `catalog` is public discovery data for a newsletter in the stack that
 * they don't subscribe to.
 */
export interface ReviewCitation {
  issueId: string;
  subject: string;
  senderId: string;
  senderName: string;
  domain: string;
  snippet: string;
  origin: 'library' | 'catalog';
  receivedAt?: string | undefined;
  url?: string | undefined;
}

/** A stack's review for one window, as served to the client. */
export interface StackReviewDto {
  stackId: string;
  windowStart: string;
  topics: ReviewTopic[];
  narrative: string;
  citations: ReviewCitation[];
  editionCount: number;
  generatedAt: string;
}

/** One topic in the cross-stack rollup — same chip, plus which stacks it spans. */
export interface RollupTopic extends ReviewTopic {
  /** Distinct stacks covering this topic. */
  stackCount: number;
  /** Titles of those stacks, for the chip tooltip. */
  stackTitles: string[];
}

/**
 * The panel atop the Stacks space. Derived from the per-stack reviews with no
 * extra model call, so it can never contradict the cards below it.
 */
export interface StacksRollupDto {
  windowStart: string;
  topics: RollupTopic[];
  narrative: string;
  /** How many stacks contributed a review. 0 → nothing to show. */
  stackCount: number;
  editionCount: number;
  /** Oldest `generatedAt` across the contributing reviews — the honest "as of". */
  generatedAt: string | null;
}

/** A candidate edition gathered for grounding, before the model sees it. */
export interface CorpusEdition {
  citation: ReviewCitation;
  /** The text the model actually reads. */
  content: string;
}
