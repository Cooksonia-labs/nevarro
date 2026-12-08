/**
 * The client-side newsletter-spend estimator behind the `/quiz` funnel. Pure
 * and unit-tested: the quiz answers ranges, so each option maps to a single
 * representative number the model can multiply through. Nothing here talks to
 * the network — the page owns the waitlist submit.
 */

/** One selectable answer: the label the user sees + the number it feeds. */
export interface QuizOption {
  label: string;
  value: number;
}

/** Step 1 — how many paid newsletters. Ranges collapse to a midpoint. */
export const SUBS_OPTIONS: QuizOption[] = [
  { label: '0', value: 0 },
  { label: '1–2', value: 1.5 },
  { label: '3–5', value: 4 },
  { label: '6–10', value: 8 },
  { label: '11+', value: 12 },
];

/** Step 2 — average monthly cost per newsletter, in dollars. */
export const COST_OPTIONS: QuizOption[] = [
  { label: 'Under $5', value: 3 },
  { label: '$5–$9', value: 7.5 },
  { label: '$10–$19', value: 15 },
  { label: '$20+', value: 25 },
];

/** Step 3 — the share actually read each month, as a fraction of 1. */
export const READ_OPTIONS: QuizOption[] = [
  { label: 'Almost all (80%+)', value: 0.9 },
  { label: 'About half (40–79%)', value: 0.6 },
  { label: 'Some (20–39%)', value: 0.3 },
  { label: 'Rarely (under 20%)', value: 0.1 },
];

/**
 * What the average U.S. household spends across all subscriptions each month
 * — the cited benchmark the result screen (and the waitlist hero) anchors
 * against.
 */
export const AVERAGE_MONTHLY_SPEND = 273;

export interface QuizEstimate {
  monthlySpend: number;
  costPerRead: number;
}

export function calcQuizResult(subs: number, avgCost: number, readPct: number): QuizEstimate {
  const monthlySpend = subs * avgCost;
  const readsPerMonth = subs * readPct; // avg 4 issues/month
  const costPerRead = readsPerMonth > 0 ? monthlySpend / (readsPerMonth * 4) : 0;
  return { monthlySpend, costPerRead };
}
