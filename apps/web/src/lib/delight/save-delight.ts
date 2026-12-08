import { popConfetti } from './confetti';
import { isFirstSaveToday, markSavedToday } from './first-save';
import { playTock } from './sound';

/**
 * The non-visual half of the save moment (Task 4.13, step 1 + 4).
 *
 * Fire this once per *single* save (skip it for bulk saves so a
 * select-all-and-save doesn't machine-gun the sound). The icon's
 * fill + spring is handled separately by the SaveBurst component; this
 * just owns the tock and the once-a-day confetti.
 *
 * @param origin optional screen point to launch confetti from (e.g. the
 *   clicked button's centre); falls back to a sensible centre.
 */
export function triggerSaveDelight(origin?: { x: number; y: number }): void {
  const firstToday = isFirstSaveToday();
  markSavedToday();
  playTock();
  if (firstToday) void popConfetti(origin);
}
