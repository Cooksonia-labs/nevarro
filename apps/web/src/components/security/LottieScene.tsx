import { useEffect, useRef } from 'react';
import animationData from '../../assets/space-battle.lottie.json';
import type { SecurityCheckPhase } from '../../lib/security/security-check';

/**
 * Plays the pixel-art space battle (apps/web/src/assets/space-battle.lottie.json).
 *
 * `lottie-web` is heavy, so its renderer is dynamically imported — the chunk
 * only loads the first time the gate actually mounts, never weighing down the
 * initial bundle (same pattern as the confetti delight). We use the `lottie_light`
 * SVG build (no expression engine) to keep that chunk as small as possible.
 *
 * The asset carries two marker segments. We drive them by frame:
 *   loop     frames 0–120  — looped while `phase === 'checking'`
 *   victory  frames 120–195 — played once when `phase === 'victory'`
 *
 * To swap in a different animation, replace the JSON with any Lottie whose
 * loop ends at LOOP_END and whose victory beat runs LOOP_END → OP.
 */
const LOOP_END = 120;
const OP = 195;

// Minimal shape of the bits of the lottie-web instance we touch.
interface LottieAnim {
  loop: boolean;
  playSegments: (segments: [number, number], force: boolean) => void;
  destroy: () => void;
}

// Minimal shape of the lottie-web module default export we rely on.
interface LottiePlayer {
  loadAnimation: (config: Record<string, unknown>) => LottieAnim;
}

function playLoop(anim: LottieAnim) {
  anim.loop = true;
  anim.playSegments([0, LOOP_END], true);
}

function playVictory(anim: LottieAnim) {
  anim.loop = false;
  anim.playSegments([LOOP_END, OP], true);
}

export function LottieScene({
  phase,
  className,
}: {
  phase: Exclude<SecurityCheckPhase, 'idle'>;
  className?: string;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const animRef = useRef<LottieAnim | null>(null);
  const phaseRef = useRef(phase);
  phaseRef.current = phase;

  // Load the player once, on mount.
  useEffect(() => {
    let cancelled = false;
    let anim: LottieAnim | undefined;

    (async () => {
      try {
        const mod = (await import('lottie-web/build/player/lottie_light')) as unknown as {
          default: LottiePlayer;
        };
        if (cancelled || !containerRef.current) return;
        anim = mod.default.loadAnimation({
          container: containerRef.current,
          renderer: 'svg',
          loop: true,
          autoplay: false,
          animationData,
          rendererSettings: { preserveAspectRatio: 'xMidYMid slice' },
        });
        animRef.current = anim;
        if (phaseRef.current === 'victory') playVictory(anim);
        else playLoop(anim);
      } catch {
        // SVG renderer unavailable (jsdom / locked-down env) — the gate's own
        // static fallback covers the visual; nothing to do here.
      }
    })();

    return () => {
      cancelled = true;
      anim?.destroy();
      animRef.current = null;
    };
  }, []);

  // React to phase flips after the player is live.
  useEffect(() => {
    const anim = animRef.current;
    if (!anim) return;
    if (phase === 'victory') playVictory(anim);
    else playLoop(anim);
  }, [phase]);

  return <div ref={containerRef} className={className} aria-hidden="true" />;
}
