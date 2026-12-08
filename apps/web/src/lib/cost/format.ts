export function formatDollars(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

export function formatDollarsCompact(cents: number): string {
  const dollars = cents / 100;
  if (dollars >= 100 || Number.isInteger(dollars)) {
    return `$${dollars.toFixed(0)}`;
  }
  return `$${dollars.toFixed(2)}`;
}

export function formatPercent(rate: number, digits = 0): string {
  return `${(rate * 100).toFixed(digits)}%`;
}

/**
 * Quartile of `cents` within `population`, by rank. Returns `1`..`4`
 * where 4 is the most expensive quartile. Uses strict-less-than for
 * the rank so that ties bias toward the higher bucket — a $0.75/read
 * sub sitting at exactly the 75th percentile lands in the red zone,
 * which is the affordance we want for the cost surface.
 */
export function quartileOf(cents: number, population: number[]): 1 | 2 | 3 | 4 {
  const cleaned = population.filter((n) => Number.isFinite(n));
  if (cleaned.length === 0) return 1;
  const lower = cleaned.filter((v) => v < cents).length;
  const rank = lower / cleaned.length;
  if (rank < 0.25) return 1;
  if (rank < 0.5) return 2;
  if (rank < 0.75) return 3;
  return 4;
}

export function quartileToneClass(q: 1 | 2 | 3 | 4): string {
  if (q === 1) return 'text-[color:var(--success)]';
  if (q === 2) return 'text-[color:var(--n-700)]';
  if (q === 3) return 'text-[color:var(--spend)]';
  return 'text-[color:var(--danger)]';
}
