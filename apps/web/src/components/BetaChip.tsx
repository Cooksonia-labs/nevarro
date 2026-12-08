import { BETA } from '../lib/beta';
import { ACCENT_PILL } from './plan/PlanBadge';

/**
 * The permanent "this is a beta" mark, worn by the app chrome (Home rail, inbox
 * header) and the public header.
 *
 * Deliberately **not** dismissible — that's the division of labour with
 * `<BetaBanner>`. The banner carries the ask ("tell us what broke") and can be
 * waved away; this chip is the standing fact, so a tester who dismissed the
 * banner on day one still knows on day thirty what they're looking at.
 *
 * Reuses `ACCENT_PILL`, the audited `--n-50`-on-`--accent` pair, so it can't
 * drift from the plan pills. `uppercase` is `text-transform`, so the DOM text —
 * and the accessible name — stays "Beta", not "BETA".
 */
export function BetaChip({ className = '' }: { className?: string }) {
  if (!BETA) return null;
  return <span className={`${ACCENT_PILL} ${className}`}>Beta</span>;
}
