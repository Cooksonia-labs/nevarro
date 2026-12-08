import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

import { useMotionEnabled } from '../../lib/delight/motion';
import { usePixelEgg } from '../../lib/delight/pixel-egg';

/** How long the banner sits on screen before it gets out of the way. */
const VISIBLE_MS = 2000;

/**
 * The "PIXEL MODE" banner shown when the egg switches on.
 *
 * It exists for one practical reason on top of the fun: the egg used to flip in
 * total silence, so a user who triggered it by accident got a suddenly-blocky
 * inbox and no hint of what happened or how to undo it. The banner names the
 * state and carries the exit.
 *
 * Deliberately **not** routed through `useToast()`. The four-tier toast
 * taxonomy is about consequences (success / info / warning / error) and this is
 * none of them; it also has to render outside the router, and it wants the flat
 * hard-edged treatment the app's toasts specifically don't have.
 */
export function PixelModeToast() {
  const on = usePixelEgg();
  const motion = useMotionEnabled();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!on) {
      setVisible(false);
      return;
    }
    setVisible(true);
    const timer = window.setTimeout(() => setVisible(false), VISIBLE_MS);
    return () => window.clearTimeout(timer);
  }, [on]);

  if (!visible || typeof document === 'undefined') return null;

  return createPortal(
    <div
      role="status"
      // No radius, no `.material` blur, vivid brand colours: the retro look is
      // the whole point, and this is logo-adjacent egg chrome rather than
      // interactive UI, so the AA-safe accent token isn't the right call here.
      className={`pointer-events-none fixed bottom-8 left-1/2 z-[9998] -translate-x-1/2 border-2 border-[#0061ff] bg-[#0a2540] px-4 py-2 font-mono text-xs font-bold uppercase tracking-[0.2em] text-[#bfd9ff] ${
        motion ? 'animate-pixel-toast-in' : ''
      }`}
    >
      Pixel mode
      <span className="ml-3 font-normal normal-case tracking-normal text-[#6ea8ff]">
        Esc to exit
      </span>
    </div>,
    document.body,
  );
}
