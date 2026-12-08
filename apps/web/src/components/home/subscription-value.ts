import type { SubscriptionListItem } from '@nevarro/api-client';

/**
 * A single 0–100 "priority score" for a subscription, blending how much you
 * actually read it with what each read costs. Engagement (read rate) is the
 * backbone; a paid sub is then discounted by its cost-per-read so an expensive
 * newsletter you rarely open sinks below a free one you always read.
 *
 * Returns `null` when there isn't enough signal yet (no reads recorded and too
 * few issues received to judge) — those are surfaced as "New", never as a
 * verdict, and sort to the bottom of the ranking.
 *
 * Deliberately deterministic and dependency-free so it can be unit-tested and
 * so the same row always renders the same verdict. This is a client-side
 * heuristic (the brief's interim until a first-class value endpoint exists).
 */
export function valueScore(sub: SubscriptionListItem): number | null {
  const isPaid = sub.monthlyCostCents > 0;

  if (sub.readRate === null) {
    // No engagement signal. If it's paid and we've received enough to judge,
    // that silence is itself a (bad) signal; otherwise it's just too new.
    if (isPaid && sub.issuesReceivedLast90Days >= 3) return 12;
    return null;
  }

  let score = Math.round(sub.readRate * 100);

  if (isPaid) {
    if (sub.costPerReadCents === null) {
      // Paying, but nothing read in the window — cap it low regardless of rate.
      score = Math.min(score, 15);
    } else {
      // Penalise expensive-per-read: ~$0.50 ≈ −10, $1 ≈ −20, capped at −35.
      const perReadDollars = sub.costPerReadCents / 100;
      score -= Math.min(35, Math.round(perReadDollars * 20));
    }
  }

  return Math.max(0, Math.min(100, score));
}

export type ValueVerdict = 'keep' | 'watch' | 'cancel' | 'new';

export interface VerdictMeta {
  verdict: ValueVerdict;
  label: string;
  /** CSS custom-property token driving the chip colour. */
  toneVar: string;
}

/**
 * Labels are **judgements, not imperatives**.
 *
 * These read as "Keep" and "Cancel" until 2026-09, sitting at the right-hand
 * edge of a row where a button would be — so they looked like controls. They
 * are not: this surface is read-only intelligence, and the real cancel flow is
 * the three-tier unsubscribe cascade on `/subscriptions`. Clicking one did
 * nothing, which is worse than not offering it.
 *
 * Phrase any new verdict the same way: something you could say about a
 * subscription, never something you could do to one.
 */
const VERDICTS: Record<ValueVerdict, VerdictMeta> = {
  keep: { verdict: 'keep', label: 'Worth it', toneVar: 'var(--success)' },
  watch: { verdict: 'watch', label: 'Watch', toneVar: 'var(--spend)' },
  cancel: { verdict: 'cancel', label: 'Worth cutting', toneVar: 'var(--danger)' },
  new: { verdict: 'new', label: 'Too new to tell', toneVar: 'var(--text-muted)' },
};

export function verdictForScore(score: number | null): VerdictMeta {
  if (score === null) return VERDICTS.new;
  if (score >= 70) return VERDICTS.keep;
  if (score >= 40) return VERDICTS.watch;
  return VERDICTS.cancel;
}

export interface RankedSubscription {
  sub: SubscriptionListItem;
  score: number | null;
  meta: VerdictMeta;
}

/**
 * Active subscriptions ranked best-value first. Scored rows sort by descending
 * score; unscored ("New") rows always sit at the bottom, then alphabetical as a
 * stable tiebreak so the order never jitters between renders.
 */
export function rankByValue(subs: SubscriptionListItem[]): RankedSubscription[] {
  return subs
    .filter((s) => s.status === 'ACTIVE')
    .map((sub) => {
      const score = valueScore(sub);
      return { sub, score, meta: verdictForScore(score) };
    })
    .sort((a, b) => {
      if (a.score === null && b.score === null) {
        return a.sub.senderName.localeCompare(b.sub.senderName);
      }
      if (a.score === null) return 1;
      if (b.score === null) return -1;
      if (b.score !== a.score) return b.score - a.score;
      return a.sub.senderName.localeCompare(b.sub.senderName);
    });
}
