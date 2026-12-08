/**
 * Remembers that someone picked Pro on the way into signup, so Settings can
 * offer to finish the upgrade once they have an account.
 *
 * sessionStorage rather than the URL alone: an OAuth round-trip through Google
 * or Apple leaves and re-enters the app, dropping any query param.
 *
 * We deliberately do NOT fire checkout straight after signup. With Stripe
 * unconfigured it is a guaranteed 503 — that would route every Pro signup into
 * a dead end in their first ten seconds — and even with Stripe live it asks for
 * money before the account holds a single number Pro exists to show.
 *
 * Mirrors `lib/discover/pending-subscribe.ts`.
 */
const KEY = 'nevarro:pending-plan';

export type PendingPlan = 'pro';

export function storePendingPlan(plan: PendingPlan): void {
  try {
    window.sessionStorage.setItem(KEY, plan);
  } catch {
    // Private mode / storage disabled — the intent is a nicety, never required.
  }
}

export function readPendingPlan(): PendingPlan | null {
  try {
    return window.sessionStorage.getItem(KEY) === 'pro' ? 'pro' : null;
  } catch {
    return null;
  }
}

export function clearPendingPlan(): void {
  try {
    window.sessionStorage.removeItem(KEY);
  } catch {
    // ignore
  }
}
