export const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

/**
 * 0..1 intensity for a cell, given its value and the matrix max.
 * Uses a sqrt curve so low-but-nonzero cells are still visible — a
 * linear ramp washes out the long tail of small reads.
 */
export function intensity(value: number, max: number): number {
  if (max <= 0 || value <= 0) return 0;
  return Math.sqrt(Math.min(1, value / max));
}

/**
 * Formats a reading-seconds total as a short, glanceable string for
 * heatmap hover tooltips.
 */
export function formatSeconds(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  const mins = Math.round(seconds / 60);
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins === 0 ? `${hours}h` : `${hours}h ${remMins}m`;
}
