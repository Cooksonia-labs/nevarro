/**
 * Turning "what is going on with AI in the past week" into a time bound.
 *
 * Ask's retrieval had no notion of recency: "in the past week" was three more
 * tokens competing with "AI" in a keyword match, so a question explicitly about
 * this week could be answered from an edition eight months old, and the model —
 * told to answer only from the numbered Sources — would present it as current.
 *
 * Deliberately a **pure lexical function, not a model call**, for the same
 * reasons recorded at the top of `topic.ts`: a structured-extraction round trip
 * in front of every turn adds latency and a failure mode, and cannot be
 * unit-tested without a provider.
 *
 * It is conservative in the way `turn.ts` and `topic.ts` are: it may only ever
 * *fail to* recognise a window. Anything it does not match returns `null` and
 * retrieval behaves exactly as it did before, unfiltered. A missed window costs
 * recency; a wrongly-invented one silently hides the answer.
 *
 * ## Why this does not reuse `stack-review/window.ts`
 *
 * That module buckets to **UTC Monday midnight**, and its own header says why:
 * the boundary is a cache key, so a rolling window would regenerate a review on
 * every request. Nothing is cached here, and a reader who says "the past week"
 * on a Wednesday means the last seven days — not "since Monday", which on a
 * Monday morning would be a window a few hours wide. Same words, different
 * semantics; sharing the function would import a constraint that is not ours.
 *
 * `now` is always injected. Never read the clock in here, so tests stay
 * deterministic.
 */

/** A resolved window: everything at or after `since` is in scope. */
export interface AskWindow {
  since: Date;
  /**
   * How to refer to the window in prose, already phrased to follow "in" or
   * "from" — the prompt embeds it, and the model echoes it back to the reader.
   */
  label: string;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Recognised phrasings, longest first so "the past couple of weeks" wins over
 * "the past". Each maps to a number of days back from `now`.
 *
 * Closed set, no prefix matching, no regex over user text beyond normalisation:
 * a phrase either appears here or there is no window. Adding one is a one-line
 * change and a one-line test.
 */
const PHRASES: ReadonlyArray<readonly [phrase: string, days: number, label: string]> = [
  // Longest first within each family.
  ['past couple of weeks', 14, 'the past two weeks'],
  ['last couple of weeks', 14, 'the past two weeks'],
  ['past two weeks', 14, 'the past two weeks'],
  ['last two weeks', 14, 'the past two weeks'],
  ['past 2 weeks', 14, 'the past two weeks'],
  ['last 2 weeks', 14, 'the past two weeks'],
  ['past fortnight', 14, 'the past two weeks'],

  ['past three months', 90, 'the past three months'],
  ['last three months', 90, 'the past three months'],
  ['past 3 months', 90, 'the past three months'],
  ['last 3 months', 90, 'the past three months'],
  ['past quarter', 90, 'the past quarter'],
  ['last quarter', 90, 'the past quarter'],

  ['past six months', 180, 'the past six months'],
  ['last six months', 180, 'the past six months'],
  ['past 6 months', 180, 'the past six months'],
  ['last 6 months', 180, 'the past six months'],

  ['past month', 30, 'the past month'],
  ['last month', 30, 'the past month'],
  ['past 30 days', 30, 'the past 30 days'],
  ['last 30 days', 30, 'the past 30 days'],
  ['this month', 30, 'the past month'],

  ['past week', 7, 'the past week'],
  ['last week', 7, 'the past week'],
  ['past 7 days', 7, 'the past week'],
  ['last 7 days', 7, 'the past week'],
  ['this week', 7, 'the past week'],
  ['recently', 7, 'the past week'],
  ['lately', 7, 'the past week'],

  ['past few days', 3, 'the past few days'],
  ['last few days', 3, 'the past few days'],
  ['past 3 days', 3, 'the past few days'],
  ['last 3 days', 3, 'the past few days'],

  ['past 48 hours', 2, 'the past two days'],
  ['last 48 hours', 2, 'the past two days'],
  ['past two days', 2, 'the past two days'],
  ['last two days', 2, 'the past two days'],

  ['past 24 hours', 1, 'the past day'],
  ['last 24 hours', 1, 'the past day'],
  ['yesterday', 1, 'the past day'],
  ['today', 1, 'today'],
];

/** Lowercase, collapse whitespace, drop punctuation that splits a phrase. */
function normalize(question: string): string {
  return question
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The window `question` asks for, or `null` when it names none.
 *
 * Matches on a normalised copy, so "What's going on with AI in the past week?"
 * and "past week" both resolve. The first entry in {@link PHRASES} that appears
 * wins, and the table is ordered longest-first inside each family so a longer
 * phrase is never shadowed by a shorter one it contains.
 */
export function parseAskWindow(question: string, now: Date): AskWindow | null {
  const text = normalize(question);
  if (!text) return null;

  for (const [phrase, days, label] of PHRASES) {
    if (!text.includes(phrase)) continue;
    return { since: new Date(now.getTime() - days * MS_PER_DAY), label };
  }
  return null;
}

/**
 * Typesense `filter_by` clause for a window, in whole seconds.
 *
 * The edition index stores `received_at` as a unix **second** count
 * (`createTypesenseEditionSearcher` reads it as a number), so the bound is
 * floored to seconds rather than passed as milliseconds — a millisecond value
 * here is ~1000× too large and filters every edition away, which reads as "no
 * sources" rather than as a bug.
 */
export function windowFilterClause(window: AskWindow): string {
  return `received_at:>=${Math.floor(window.since.getTime() / 1000)}`;
}
