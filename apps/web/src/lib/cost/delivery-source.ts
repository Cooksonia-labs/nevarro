import type { DeliverySource } from '@nevarro/api-client';

/**
 * The words for how a subscription actually receives editions.
 *
 * One copy, used by the subscriptions row and the status modal, because they
 * are answering the same question in two places and a second copy is how they
 * drift into saying different things about one row.
 *
 * **Why this exists at all.** `ACTIVE` has always meant two materially different
 * situations: the publisher is mailing the user, or Nevarro is reading a public
 * feed on their behalf and the publisher has never heard of them. Both are
 * working subscriptions and one is clearly better, and until now the UI could
 * not tell them apart — so "subscribed" was a promise the product only sometimes
 * kept, with no way for a reader to know which time it was.
 *
 * This is deliberately **not** a new status. Delivery route and health are
 * different axes; folding an `RSS_ONLY` value into the state enum would force
 * every consumer to handle it and would still not say whether the thing works.
 */
export interface DeliverySourceCopy {
  /** Row qualifier, e.g. "via web feed". Null when there is nothing to say. */
  label: string | null;
  /** One sentence for the status modal. Null when there is nothing to say. */
  detail: string | null;
}

export function deliverySourceCopy(source: DeliverySource, inferred: boolean): DeliverySourceCopy {
  switch (source) {
    case 'PUBLISHER':
      return {
        label: withAssumed('direct from publisher', inferred),
        detail: 'The publisher sends these editions to you directly, so you get them in full.',
      };
    case 'RSS':
      return {
        label: withAssumed('via web feed', inferred),
        detail:
          'Nevarro reads this publisher’s public feed on your behalf. The publisher has not been told about you, so you get whatever their feed carries.',
      };
    // Nothing is being delivered, or the subscription predates the column.
    // Renders as a bare row rather than a third label: `UNKNOWN` is the absence
    // of an answer, and inventing a word for it would read as a third kind of
    // working.
    case 'UNKNOWN':
      return NOTHING_TO_SAY;
  }
  // Reached only when the value violates its own type — a client running ahead
  // of a server that does not send the field yet, or a cached response from
  // before it existed. The switch is exhaustive over `DeliverySource`, so TS
  // still flags a new member; this is purely the runtime floor.
  //
  // It is not hypothetical. Without it the function returns `undefined`, callers
  // destructure it, and the *entire subscriptions list* throws rather than one
  // row losing a qualifier — a page-level crash to avoid omitting six words.
  return NOTHING_TO_SAY;
}

const NOTHING_TO_SAY: DeliverySourceCopy = { label: null, detail: null };

/**
 * A backfilled guess and a watched observation must not read identically — that
 * is the whole reason `deliverySourceInferred` is persisted and travels to the
 * client. Rendering them the same way launders the guess into a fact, which is
 * the failure the column exists to prevent.
 */
function withAssumed(label: string, inferred: boolean): string {
  return inferred ? `${label} (assumed)` : label;
}

/**
 * What, if anything, to say about the *thickness* of a feed-fed subscription.
 *
 * Two different problems used to share one warning, keyed on the wrong number.
 * `shouldWarnThinFeed(source, issuesSeeded)` fired when the subscribe inserted
 * nothing — but an insert of zero is also what the **second** subscriber to a
 * perfectly healthy publication gets, because an edition is stored once and
 * shared. So the modal showed "8 recent editions from the publisher's feed are
 * ready to read" and "Nothing has arrived from this feed yet" one sentence
 * apart, and the reader it was meant to help — the one whose feed carries
 * headline-and-a-link stubs — was told nothing at all, because their eight
 * stubs seeded fine.
 *
 * They are now two answers off two server-computed fields:
 *
 *   - `empty`    — the feed resolved but has delivered nothing. Subscribing
 *                  directly with the publisher is the better route.
 *   - `excerpts` — editions arrive, but they are summaries. Measured on the
 *                  server from stored read-times; the client never sees body
 *                  sizes and must not guess at them.
 *
 * Still conditional, never boilerplate — the original reasoning holds and the
 * numbers behind it are real. Measured over the seed catalog's live feeds:
 * Substack sits at a median 23.7 KB per item and Ghost at 30.8 KB (full text),
 * while a third of publications that resolve a feed carry under 4 KB and a hard
 * tail carries almost nothing — Stratechery 150 B/item, The Diff 131 B, Web
 * Tools Weekly 31 B. A warning shown on all of them would be false for the
 * publishers where RSS is excellent, and one that is usually wrong is ignored.
 */
export type FeedThinness = 'empty' | 'excerpts' | null;

export function feedThinness(
  source: DeliverySource,
  deliverableIssues: number,
  feedDeliversExcerpts: boolean | null,
): FeedThinness {
  if (source !== 'RSS') return null;
  if (deliverableIssues === 0) return 'empty';
  return feedDeliversExcerpts === true ? 'excerpts' : null;
}

export const FEED_THINNESS_COPY: Record<Exclude<FeedThinness, null>, string> = {
  empty:
    'Nothing has arrived from this feed yet. If it stays empty, subscribing directly with the publisher is the more reliable route.',
  // Names what the reader will actually see when they open one, and what to do
  // about it. "May be truncated" would leave them to discover it themselves.
  excerpts:
    'This publisher’s feed carries summaries rather than full articles, so editions here will be short. Subscribing directly with the publisher gets you the whole thing.',
};
