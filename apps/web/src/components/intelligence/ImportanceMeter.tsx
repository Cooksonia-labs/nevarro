import { Numeric } from '@nevarro/ui';

export interface ImportanceMeterProps {
  /** 0–10, anchored server-side so most editions land at 3–5. */
  score: number;
}

/**
 * How much an edition matters, 0–10.
 *
 * **The colour is carried by the segments and a dot, never by the numerals.**
 * `--danger` / `--accent` / `--spend` as *text* on the `--n-100` card fill misses
 * AA — that's the exact pair the feedback section already lost, and
 * `apps/web/tests/contrast.test.ts` fails the build on it. Non-text marks are
 * exempt, so the tone lives in a 10-segment bar and a dot while the number stays
 * neutral `--n-900`.
 *
 * The bar also does real work: a bare "8/10" invites the reader to calibrate
 * against nothing, while ten segments make the scale visible at a glance.
 */
export function ImportanceMeter({ score }: ImportanceMeterProps) {
  const clamped = Math.min(10, Math.max(0, Math.round(score)));
  const tone = toneFor(clamped);

  return (
    <div
      className="flex items-center gap-2"
      data-testid="importance-meter"
      // One label rather than eleven segment nodes for a screen reader to walk.
      role="img"
      aria-label={`Importance ${clamped} out of 10`}
    >
      <span
        aria-hidden="true"
        className="h-2 w-2 shrink-0 rounded-full"
        style={{ backgroundColor: tone }}
      />
      <span className="text-[13px] font-semibold text-[color:var(--n-900)]">
        <Numeric>{clamped}</Numeric>
        <span className="text-[color:var(--text-muted)]">/10</span>
      </span>
      <span aria-hidden="true" className="ml-0.5 flex gap-[2px]">
        {Array.from({ length: 10 }, (_, i) => (
          <span
            key={i}
            className="h-3 w-[3px] rounded-full"
            style={{
              backgroundColor: i < clamped ? tone : 'var(--n-200)',
            }}
          />
        ))}
      </span>
    </div>
  );
}

/**
 * Three bands matching the prompt's own anchoring: routine, useful, act-on-it.
 * `--spend` for the middle rather than `--accent`, so the accent colour stays
 * the app's "interactive" signal and doesn't read as a link here.
 */
function toneFor(score: number): string {
  if (score >= 8) return 'var(--danger)';
  if (score >= 6) return 'var(--spend)';
  return 'var(--success)';
}
