import { motionEnabledNow } from './motion';

/**
 * A small one-shot confetti pop (Task 4.13, step 1).
 *
 * `canvas-confetti` is imported dynamically so it never weighs down the
 * initial bundle — the chunk loads the first time a burst actually fires
 * (once a day, on the first save). No-op when motion is disabled, and
 * canvas-confetti's own `disableForReducedMotion` is a second belt-and-
 * braces guard on the OS setting.
 */

// Brand palette — confetti needs literal colours, so these mirror the brand
// tokens in apps/web/src/index.css: brand blue, deep fold blue, and ice.
const BRAND_COLORS = ['#0061ff', '#0052d9', '#bfd9ff'];

// canvas-confetti animates on a 2D canvas across rAF frames; in an
// environment without a usable context (jsdom, some headless setups) it
// throws *inside* a later frame, escaping any try/catch around the call.
// Bail out before we ever start it.
let canvasSupported: boolean | null = null;
function canRenderCanvas(): boolean {
  if (canvasSupported !== null) return canvasSupported;
  if (typeof document === 'undefined') return (canvasSupported = false);
  try {
    canvasSupported = Boolean(document.createElement('canvas').getContext('2d'));
  } catch {
    canvasSupported = false;
  }
  return canvasSupported;
}

export async function popConfetti(origin?: { x: number; y: number }): Promise<void> {
  if (!motionEnabledNow()) return;
  if (typeof window === 'undefined') return;
  if (!canRenderCanvas()) return;

  try {
    const confetti = (await import('canvas-confetti')).default;
    const normalized =
      origin && window.innerWidth > 0 && window.innerHeight > 0
        ? { x: origin.x / window.innerWidth, y: origin.y / window.innerHeight }
        : { x: 0.5, y: 0.6 };

    confetti({
      particleCount: 36,
      spread: 55,
      startVelocity: 28,
      gravity: 1.1,
      scalar: 0.8,
      ticks: 120,
      origin: normalized,
      colors: BRAND_COLORS,
      disableForReducedMotion: true,
    });
  } catch {
    // Pure delight — if the chunk fails to load, skip it silently.
  }
}

/**
 * The burst for the `pixel` easter egg switching on: chunky flat squares rather
 * than the save pop's small tumbling confetti, so the particles read as loose
 * pixels shaken out of the interface.
 *
 * `shapes: ['square']` picks the shape and `flat: true` drops canvas-confetti's
 * 3D tumble — a rotating square catches the light like paper, and a pixel
 * shouldn't. `scalar` is up from the save pop's 0.8 for the same reason: at the
 * default size they read as glitter.
 *
 * Same guards as {@link popConfetti}: no-op when motion is disabled or there's
 * no usable canvas.
 */
export async function popPixelBurst(origin?: { x: number; y: number }): Promise<void> {
  if (!motionEnabledNow()) return;
  if (typeof window === 'undefined') return;
  if (!canRenderCanvas()) return;

  try {
    const confetti = (await import('canvas-confetti')).default;
    const normalized =
      origin && window.innerWidth > 0 && window.innerHeight > 0
        ? { x: origin.x / window.innerWidth, y: origin.y / window.innerHeight }
        : { x: 0.5, y: 0.6 };

    confetti({
      particleCount: 40,
      spread: 70,
      startVelocity: 30,
      gravity: 1,
      scalar: 1.2,
      ticks: 110,
      shapes: ['square'],
      flat: true,
      origin: normalized,
      colors: BRAND_COLORS,
      disableForReducedMotion: true,
    });
  } catch {
    // Pure delight — if the chunk fails to load, skip it silently.
  }
}

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

/**
 * A small "fireworks" celebration for subscribing — a few quick radial bursts
 * (spread 360) staggered in time and offset in space so they read as fireworks
 * rather than one confetti pop. Same guards as {@link popConfetti}: no-op when
 * motion is disabled or no usable canvas is available.
 *
 * @param origin optional screen point to centre the bursts on (the clicked
 *   Subscribe button); falls back to screen centre.
 */
export async function popFireworks(origin?: { x: number; y: number }): Promise<void> {
  if (!motionEnabledNow()) return;
  if (typeof window === 'undefined') return;
  if (!canRenderCanvas()) return;

  try {
    const confetti = (await import('canvas-confetti')).default;
    const base =
      origin && window.innerWidth > 0 && window.innerHeight > 0
        ? { x: origin.x / window.innerWidth, y: origin.y / window.innerHeight }
        : { x: 0.5, y: 0.5 };

    const burst = (dx: number, dy: number): void => {
      confetti({
        particleCount: 24,
        spread: 360,
        startVelocity: 26,
        gravity: 0.9,
        scalar: 0.7,
        ticks: 90,
        origin: { x: clamp01(base.x + dx), y: clamp01(base.y + dy) },
        colors: BRAND_COLORS,
        disableForReducedMotion: true,
      });
    };

    burst(0, 0);
    window.setTimeout(() => burst(-0.08, -0.05), 130);
    window.setTimeout(() => burst(0.08, -0.03), 260);
  } catch {
    // Pure delight — skip silently if the chunk fails to load.
  }
}
