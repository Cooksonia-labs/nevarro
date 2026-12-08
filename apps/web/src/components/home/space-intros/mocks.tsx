import type { ReactNode } from 'react';

/**
 * Shared miniatures for the per-space first-run demos.
 *
 * Same idiom as the `StacksIntro` mocks and the landing-page feature mocks:
 * token-driven CSS, **no image fetch**, nothing added to the bundle, so light
 * and dark both work for free. The whole stage is already `aria-hidden` inside
 * `IntroWalkthrough`, so nothing here needs its own a11y treatment — these are
 * decoration, and the sentence beneath them carries the meaning.
 *
 * Six spaces drawing the same card/row/chip shapes is why these live here
 * rather than being hand-rolled six times.
 */

/** The three semantic tints the app already uses for categorical fills. */
export const TINTS = ['var(--accent)', 'var(--success)', 'var(--spend)'];

/** The white-ish panel most mocks sit on, against the stage's `--n-100`. */
export function MockCard({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`w-full max-w-[268px] rounded-xl border border-[color:var(--n-200)] bg-[color:var(--n-50)] p-3 ${className}`}
    >
      {children}
    </div>
  );
}

/** A bar of "text" — width is a Tailwind class so callers can vary the rhythm. */
export function MockLine({
  w = 'w-3/4',
  tone = 'var(--n-300)',
  className = '',
}: {
  w?: string;
  tone?: string;
  className?: string;
}) {
  return (
    <span className={`block h-1.5 rounded-full ${w} ${className}`} style={{ background: tone }} />
  );
}

/** A sender/newsletter avatar. */
export function MockDot({ tint, size = 'h-5 w-5' }: { tint: string; size?: string }) {
  return (
    <span className={`${size} shrink-0 rounded-full opacity-80`} style={{ background: tint }} />
  );
}

/** Avatar + two lines — the app's list row, shrunk. */
export function MockRow({
  tint,
  trailing,
  className = '',
}: {
  tint: string;
  trailing?: ReactNode;
  className?: string;
}) {
  return (
    <div className={`flex items-center gap-2 ${className}`}>
      <MockDot tint={tint} />
      <span className="min-w-0 flex-1">
        <MockLine w="w-3/4" />
        <MockLine w="w-1/2" tone="var(--n-200)" className="mt-1" />
      </span>
      {trailing}
    </div>
  );
}

/** A small pill — a tag, a count, a verdict. */
export function MockChip({
  children,
  tone = 'var(--n-700)',
  filled = false,
}: {
  children: ReactNode;
  tone?: string;
  filled?: boolean;
}) {
  return (
    <span
      className="shrink-0 rounded-full px-2 py-0.5 text-[9px] font-semibold"
      style={
        filled
          ? { background: tone, color: 'var(--n-50)' }
          : { color: tone, background: `color-mix(in srgb, ${tone} 14%, transparent)` }
      }
    >
      {children}
    </span>
  );
}

/** The tiny uppercase caption that heads a group. */
export function MockLabel({ children }: { children: ReactNode }) {
  return (
    <div className="text-[9px] font-semibold uppercase tracking-wider text-[color:var(--text-muted)]">
      {children}
    </div>
  );
}

/** A KPI tile — used by the spend demo. */
export function MockStat({ label, value, tone }: { label: string; value: string; tone: string }) {
  return (
    <div className="flex-1 rounded-lg border border-[color:var(--n-200)] bg-[color:var(--n-50)] px-2 py-1.5">
      <div className="text-[8px] font-semibold uppercase tracking-wider text-[color:var(--text-muted)]">
        {label}
      </div>
      <div className="mt-0.5 text-[13px] font-semibold" style={{ color: tone }}>
        {value}
      </div>
    </div>
  );
}
