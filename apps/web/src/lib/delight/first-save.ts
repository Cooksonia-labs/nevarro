/**
 * "First save of the day" tracking (Task 4.13, step 1).
 *
 * The confetti pop fires only on the *first* save each day — celebrate the
 * moment, then get out of the way so a power user saving twenty things in a
 * row never sees a second burst. Keyed on the local calendar day so the
 * reset lines up with the user's sense of "today", not UTC midnight.
 */
const KEY = 'nevarro:delight:last-save-day';

function dayStamp(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** True if no save has been recorded yet for the given local day. */
export function isFirstSaveToday(now: Date = new Date()): boolean {
  if (typeof window === 'undefined') return false;
  return window.localStorage.getItem(KEY) !== dayStamp(now);
}

/** Record that a save happened today, so later saves don't re-trigger. */
export function markSavedToday(now: Date = new Date()): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(KEY, dayStamp(now));
}
