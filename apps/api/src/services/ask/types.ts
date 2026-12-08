/**
 * Shared Ask domain types.
 *
 * The API/service layer speaks lowercase mode names (`this_issue` | `library` |
 * `discover`); Prisma persists the `AskMode` enum. The maps below are the single
 * translation point between the two.
 */
import { AskMode } from '@prisma/client';

export type AskModeName = 'this_issue' | 'library' | 'discover';

export const ASK_MODE_NAMES: readonly AskModeName[] = ['this_issue', 'library', 'discover'];

export const ASK_MODE_BY_NAME: Record<AskModeName, AskMode> = {
  this_issue: AskMode.THIS_ISSUE,
  library: AskMode.LIBRARY,
  discover: AskMode.DISCOVER,
};

export const ASK_MODE_NAME_BY_ENUM: Record<AskMode, AskModeName> = {
  [AskMode.THIS_ISSUE]: 'this_issue',
  [AskMode.LIBRARY]: 'library',
  [AskMode.DISCOVER]: 'discover',
};

export function isAskModeName(value: unknown): value is AskModeName {
  return typeof value === 'string' && (ASK_MODE_NAMES as readonly string[]).includes(value);
}

/**
 * A source an answer may cite. `kind: 'issue'` is a specific edition the user
 * has in their library (or the one they're reading); `kind: 'newsletter'` is a
 * subscribe-able publication surfaced in Discover mode.
 */
/**
 * The catalog facts behind a `kind: 'newsletter'` citation.
 *
 * Present only for catalog-sourced Discover results. Shaped to map 1:1 onto the
 * web app's `DiscoverItem`, so the assistant can render the *same*
 * `DiscoverCard` the Discover space does — with a real subscribe button —
 * rather than a lookalike that drifts from it.
 *
 * Every value here comes from the catalog. The model never supplies one, which
 * is what stops it inventing a newsletter, a reader count or a signup link.
 */
export interface CitationNewsletter {
  id: string;
  name: string;
  domain: string;
  description: string;
  signupUrl: string;
  subscribed: boolean;
  paid: boolean;
  plans: { label: string | null; priceCents: number; period: string | null; url: string | null }[];
  source: 'catalog' | 'web';
  category?: string | undefined;
  subscribers?: number | undefined;
  hot?: boolean | undefined;
  founded?: string | undefined;
  author?: string | undefined;
}

export interface Citation {
  /** `NewsletterIssue.id` for an edition; the representative issue id for a newsletter. */
  issueId: string;
  subject: string;
  senderId: string;
  senderName: string;
  /** Short human-readable excerpt shown on the citation chip. */
  snippet: string;
  /**
   * `issue` — an edition in the reader's library (or the open one).
   * `newsletter` — a subscribe-able publication surfaced in Discover.
   * `web` — a public news article, from the feed registry, blended into a
   *   `library` answer when the question names a time window. Carries no
   *   `issueId`: there is nothing in Nevarro to open, only a `url` to follow.
   *
   * The UI groups by this, so a reader can always see which claims came from
   * their own newsletters and which came from outside them.
   */
  kind: 'issue' | 'newsletter' | 'web';
  /** ISO timestamp of the edition, when known. */
  receivedAt?: string | undefined;
  /** For Discover: a source/subscribe URL, when known. */
  url?: string | undefined;
  /** For a catalog-sourced Discover hit: everything needed to render a card. */
  newsletter?: CitationNewsletter | undefined;
}

/**
 * A retrieved grounding candidate: the citation the UI renders plus the `content`
 * the model actually sees for it. `score` is retrieval-relevance (higher = better);
 * it orders the context and is not shown to the user.
 */
export interface RetrievedSource {
  citation: Citation;
  content: string;
  score: number;
}
