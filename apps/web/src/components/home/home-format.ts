import type { IssueBodyState, SubscriptionListItem } from '@nevarro/api-client';

/** Time-of-day greeting, matching the prototype. */
export function greetingFor(date: Date): string {
  const h = date.getHours();
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

/**
 * "7 min" from a stored read-time in seconds, or null when unknown.
 *
 * **Deliberately not exported.** This used to be, and every card called it
 * directly — which is how a Sidebar link-stub shipped a confident "1 min read"
 * over two sentences. The number was never wrong; it was a correct measurement
 * of a body that was only ever a feed excerpt. Nothing at the call site could
 * tell the difference, so no call site did.
 *
 * `issueLength` below is the only way in, and it needs the `bodyState` to
 * answer. Keeping this private is what makes the mistake unavailable rather
 * than merely discouraged.
 */
function readMinutesLabel(seconds: number | null): string | null {
  if (!seconds || seconds <= 0) return null;
  return `${Math.max(1, Math.round(seconds / 60))} min`;
}

/**
 * What a card may honestly say about an edition's length.
 *
 * - `read` — we hold the whole thing; show the clock and the minutes.
 * - `link`  — the feed only ever carried an excerpt and fetching the article
 *   did not work (paywall, JS-only page, or a publication that genuinely just
 *   publishes links). Show where it goes, not how long it takes.
 * - `null`  — say nothing. Either unmeasured, or hydration has not resolved
 *   yet, in which case any claim we made would be about to change.
 */
export type IssueLength = { kind: 'read'; label: string } | { kind: 'link'; label: string } | null;

/** Bare host for the link chip: "sidebar.io", not "https://sidebar.io/x/y". */
export function publisherHost(sourceUrl: string | null, fallbackDomain?: string): string | null {
  if (sourceUrl) {
    try {
      return new URL(sourceUrl).hostname.replace(/^www\./, '');
    } catch {
      // Fall through to the sender's domain rather than rendering a raw URL.
    }
  }
  return fallbackDomain?.replace(/^www\./, '') || null;
}

/**
 * The dense-row form: a bare word to sit in a `sender · time · …` run.
 *
 * "Link" rather than the host, because these rows already show the sender and a
 * second domain-shaped string beside it reads as duplication. The point at this
 * density is only to not claim a duration; the full treatment is one tap away.
 */
export function compactLengthText(issue: Parameters<typeof issueLength>[0]): string | null {
  const length = issueLength(issue);
  if (!length) return null;
  return length.kind === 'read' ? length.label : 'Link';
}

export function issueLength(issue: {
  bodyState: IssueBodyState;
  readTimeSeconds: number | null;
  sourceUrl: string | null;
  sender?: { domain?: string };
}): IssueLength {
  switch (issue.bodyState) {
    case 'FEED_FULL':
    case 'HYDRATED': {
      const label = readMinutesLabel(issue.readTimeSeconds);
      return label ? { kind: 'read', label } : null;
    }
    case 'EXCERPT_ONLY': {
      const host = publisherHost(issue.sourceUrl, issue.sender?.domain);
      return { kind: 'link', label: host ?? 'Link' };
    }
    case 'PENDING':
      // Resolving. Saying "1 min" now and "6 min" after the fetch is worse than
      // saying nothing for a few minutes.
      return null;
    default:
      return null;
  }
}

/** Whole-dollar monthly spend label, e.g. "$84". */
export function monthlySpendLabel(cents: number): string {
  return `$${Math.round(cents / 100)}`;
}

/**
 * How many subscriptions look worth pruning — low engagement over a meaningful
 * window (received enough to judge, but rarely read). Derived client-side from
 * the subscriptions list (the brief's interim until a first-class endpoint).
 */
export function prunableCount(subs: SubscriptionListItem[]): number {
  return subs.filter(
    (s) =>
      s.status === 'ACTIVE' &&
      s.issuesReceivedLast90Days >= 3 &&
      s.readRate !== null &&
      s.readRate < 0.2,
  ).length;
}

/** Compact per-row timestamp: time today, weekday this week, else a short date. */
export function rowTimeLabel(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) {
    return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  }
  const days = (now.getTime() - d.getTime()) / 86_400_000;
  if (days < 7) return d.toLocaleDateString(undefined, { weekday: 'short' });
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
