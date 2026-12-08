import { useSyncExternalStore } from 'react';
import { motionEnabledNow } from './motion';

/**
 * Whether the "pixel" easter egg is on — every newsletter mark, and the Nevarro
 * mark itself, renders as chunky pixel art instead of a smooth logo.
 *
 * Deliberately **session-only** (a module-level flag, not localStorage): a
 * reload always returns to normal, so a user who triggers it by accident and
 * forgets the word can never get stuck thinking their inbox is broken.
 */
let enabled = false;
const listeners = new Set<() => void>();

/**
 * Blocks per side. 12 is the resting resolution — coarse enough to read as
 * deliberate pixel art, fine enough that a wordmark or symbol survives. The
 * coarser steps are only ever passed through on the way in (see below).
 */
export type PixelGrid = 48 | 24 | 12;

const RESTING_GRID: PixelGrid = 12;

/**
 * The "crunch": on activation the marks fall through progressively coarser
 * grids rather than snapping straight to 12, so the whole app visibly de-rezzes.
 *
 * The steps live **here, in the store**, not in each canvas. One timeout chain
 * drives a single shared value that every mounted mark subscribes to, so they
 * all crunch in lockstep; per-component timers would let rows tear apart from
 * each other at different phases of the same animation.
 */
const CRUNCH_STEPS: readonly PixelGrid[] = [48, 24, 12];
const CRUNCH_STEP_MS = 130; // 3 steps ≈ 390ms end to end

let grid: PixelGrid = RESTING_GRID;
let crunchTimers: number[] = [];

function emit(): void {
  for (const listener of listeners) listener();
}

function clearCrunch(): void {
  if (typeof window === 'undefined') return;
  for (const timer of crunchTimers) window.clearTimeout(timer);
  crunchTimers = [];
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function isPixelEggOn(): boolean {
  return enabled;
}

/**
 * Flip the egg.
 *
 * @param opts.animate run the crunch-down on activation. Ignored when motion is
 *   disabled (OS `prefers-reduced-motion` or the in-app switch), which lands
 *   straight on the resting grid — the egg is a static visual state, so quieting
 *   it means skipping the transition, not skipping the effect.
 */
export function setPixelEgg(next: boolean, opts?: { animate?: boolean }): void {
  if (next === enabled) return;
  clearCrunch();
  enabled = next;

  // Turning off is always instant: the canvases unmount on the same tick, so a
  // reverse crunch would just be an animation fighting its own teardown.
  if (!next || !opts?.animate || !motionEnabledNow() || typeof window === 'undefined') {
    grid = RESTING_GRID;
    emit();
    return;
  }

  grid = CRUNCH_STEPS[0]!;
  emit();
  for (const [i, step] of CRUNCH_STEPS.slice(1).entries()) {
    crunchTimers.push(
      window.setTimeout(
        () => {
          grid = step;
          emit();
        },
        (i + 1) * CRUNCH_STEP_MS,
      ),
    );
  }
}

export function togglePixelEgg(): void {
  setPixelEgg(!enabled);
}

/** Test-only: drop the flag so one spec can't leak into the next. */
export function resetPixelEgg(): void {
  clearCrunch();
  setPixelEgg(false);
}

export function usePixelEgg(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => enabled,
    () => false,
  );
}

/**
 * The grid every pixel canvas should currently paint at.
 *
 * Separate hook from {@link usePixelEgg} rather than one object-returning hook:
 * `useSyncExternalStore` compares snapshots by identity, so a `{on, grid}`
 * object would need a cached snapshot to avoid re-rendering every subscriber on
 * every unrelated read.
 */
export function usePixelGrid(): PixelGrid {
  return useSyncExternalStore(
    subscribe,
    () => grid,
    () => RESTING_GRID,
  );
}
