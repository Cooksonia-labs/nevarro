import { Suspense, lazy } from 'react';
import { useSecurityCheck } from '../../lib/security/security-check';
import { useMotionEnabled } from '../../lib/delight/motion';

/**
 * Full-screen "Cloudflare security check" loading gate.
 *
 * While a check is in flight a pixel-art space battle plays (a human in armour
 * fending off — and finishing off — robots); when it resolves, a short victory
 * beat plays before the gate clears. Driven entirely by `useSecurityCheck()`;
 * mount it once, globally.
 *
 * Heavy bits (the Lottie player + the animation JSON) live behind a lazy import
 * so they never touch the initial bundle, and the whole animated path is gated
 * on motion — reduced-motion users get a calm static card instead.
 */

// Lazy so the 168KB animation JSON + lottie-web chunk only load when the gate
// first appears, never on initial page load.
const LottieScene = lazy(() => import('./LottieScene').then((m) => ({ default: m.LottieScene })));

/** Tiny static pixel hero for the reduced-motion / loading fallback. */
function StaticHero() {
  const grid = [
    '..####..',
    '.######.',
    '.#~~~~#.',
    '..####..',
    '.######.',
    '.#####@@',
    '.######.',
    '.##..##.',
  ];
  const fill = (ch: string) => (ch === '~' ? '#66f2e6' : ch === '@' ? '#d9dde6' : '#0061ff');
  const px = 7;
  const w = (grid[0]?.length ?? 0) * px;
  const h = grid.length * px;
  return (
    <svg
      width={w}
      height={h}
      viewBox={`0 0 ${w} ${h}`}
      aria-hidden="true"
      shapeRendering="crispEdges"
    >
      {grid.flatMap((row, y) =>
        [...row].map((ch, x) =>
          ch === '.' ? null : (
            <rect key={`${x}-${y}`} x={x * px} y={y * px} width={px} height={px} fill={fill(ch)} />
          ),
        ),
      )}
    </svg>
  );
}

export function SecurityCheckGate() {
  const { phase } = useSecurityCheck();
  const motion = useMotionEnabled();

  if (phase === 'idle') return null;

  const won = phase === 'victory';
  const title = won ? 'Sector cleared — you’re verified' : 'Checking your browser…';
  const subtitle = won
    ? 'Thanks for waiting. Sending you through.'
    : 'Verifying you’re human before we let you through.';

  return (
    <div
      data-testid="security-check-gate"
      role="status"
      aria-live="polite"
      aria-busy={!won}
      aria-label={title}
      className="fixed inset-0 z-[90] flex flex-col items-center justify-center gap-6 overflow-hidden p-6 text-center"
      style={{
        background: 'radial-gradient(120% 120% at 50% 30%, #0b1030 0%, #070815 60%, #04050c 100%)',
        fontFamily: '"JetBrains Mono Variable", ui-monospace, SFMono-Regular, monospace',
      }}
    >
      <div className="flex w-full max-w-xl flex-col items-center gap-5">
        <div
          className="relative aspect-video w-full max-w-lg overflow-hidden rounded-xl border border-white/10 shadow-2xl"
          style={{ imageRendering: 'pixelated' }}
        >
          {motion ? (
            <Suspense
              fallback={
                <div className="flex h-full w-full items-center justify-center bg-[#070815]">
                  <StaticHero />
                </div>
              }
            >
              <LottieScene phase={phase} className="h-full w-full" />
            </Suspense>
          ) : (
            <div className="flex h-full w-full items-center justify-center bg-[#070815]">
              <StaticHero />
            </div>
          )}
        </div>

        <div className="space-y-1.5">
          <h2 className="text-lg font-semibold tracking-tight text-white">{title}</h2>
          <p className="text-sm text-white/60">{subtitle}</p>
        </div>

        {/* Indeterminate progress sweep — purely decorative, motion-gated. */}
        {motion && !won && (
          <div className="h-1 w-48 overflow-hidden rounded-full bg-white/10" aria-hidden="true">
            <div className="h-full w-1/3 rounded-full bg-[#0061ff] animate-security-sweep" />
          </div>
        )}

        <p className="text-[11px] uppercase tracking-[0.2em] text-white/30" aria-hidden="true">
          Security check · Nevarro
        </p>
      </div>
    </div>
  );
}
