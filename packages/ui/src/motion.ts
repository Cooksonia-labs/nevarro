/**
 * Nevarro motion system.
 *
 * Three durations, three easings, two springs. No one-off
 * `duration-[450ms]` or arbitrary cubic-beziers anywhere in the app — pick
 * a token or add one here.
 *
 * What moves: dialogs, sheets, dropdowns, toasts, page transitions, list
 * reordering, optimistic updates.
 *
 * What doesn't: body text, primary content reflow on data load (use
 * skeletons, not fades).
 *
 * All consumers must respect `prefers-reduced-motion: reduce` — see
 * `hooks/usePrefersReducedMotion` and the wrappers in `components/Motion/`.
 */

/** Durations in milliseconds. Pick one — do not interpolate. */
export const duration = {
  /** Micro feedback: hover, focus rings, tooltip show. */
  fast: 120,
  /** Default for component-level motion: dropdowns, toasts, dialog show. */
  base: 200,
  /** Larger surfaces: sheets, page transitions, dialog dismiss. */
  slow: 320,
} as const;

export type Duration = keyof typeof duration;

/**
 * Easing curves expressed as cubic-bezier control points (framer-motion's
 * `ease` accepts this shape directly, as does CSS via `cubic-bezier(...)`).
 */
export const easing = {
  /** Symmetric ease for state changes that don't suggest direction. */
  standard: [0.2, 0, 0, 1] as const,
  /** Enters/reveals — fast start, slow finish. */
  decelerate: [0, 0, 0, 1] as const,
  /** Exits/dismissals — slow start, fast finish. */
  accelerate: [0.4, 0, 1, 1] as const,
} as const;

export type Easing = keyof typeof easing;

/**
 * Spring presets for framer-motion. Use these instead of hand-tuning
 * stiffness/damping per-component.
 */
export const spring = {
  /** Snappy: list reordering, toggles, drawer snap. */
  snappy: { type: 'spring' as const, stiffness: 420, damping: 32, mass: 1 },
  /** Soft: optimistic update settle, sheet enter. */
  soft: { type: 'spring' as const, stiffness: 220, damping: 28, mass: 1 },
} as const;

export type Spring = keyof typeof spring;

/**
 * Reduced-motion fallback: opacity-only, near-instant. Wrappers fall back
 * to this when the user has `prefers-reduced-motion: reduce`.
 */
export const reducedMotion = {
  duration: 0.01,
  ease: 'linear' as const,
};
