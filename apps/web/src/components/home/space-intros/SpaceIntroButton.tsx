import { HomeIcons } from '@nevarro/ui';
import { useSpaceIntro } from './context';

export interface SpaceIntroButtonProps {
  /** e.g. "How Intelligence works" — say the space's name, not "this". */
  label: string;
}

/**
 * The permanent "how this works" pill in a space's header.
 *
 * The once-per-browser gate means the demo is easy to miss and impossible to
 * get back, which is exactly the trap the Stacks intro avoided by keeping a
 * replay button on screen; this is that button, generalised. Same shape as
 * `stacks-intro-replay` so the two spaces don't wear different chrome for the
 * same affordance.
 *
 * Renders nothing outside `HomeShell` (no provider) — see `useSpaceIntro`.
 */
export function SpaceIntroButton({ label }: SpaceIntroButtonProps) {
  const intro = useSpaceIntro();
  if (!intro) return null;

  return (
    <button
      type="button"
      onClick={intro.openIntro}
      data-testid="space-intro-replay"
      className="inline-flex items-center gap-1.5 rounded-full border border-[color:var(--n-300)] px-3 py-1.5 text-[13px] font-semibold text-[color:var(--n-700)] transition-colors hover:bg-[color:var(--n-100)] hover:text-[color:var(--n-900)]"
    >
      <HomeIcons.Sparkles size={14} strokeWidth={1.8} />
      {label}
    </button>
  );
}
