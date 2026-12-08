import { useState } from 'react';
import { X } from '@nevarro/ui';
import { BETA } from '../lib/beta';
import { hasDismissedBetaBanner, markBetaBannerDismissed } from '../lib/beta-banner-seen';
import { BetaChip } from './BetaChip';

interface Props {
  /** Opens the feedback dialog. The whole point of the banner. */
  onFeedback: () => void;
}

/**
 * The slim strip above the authed app during the public beta.
 *
 * Structurally this is `OfflineBanner` — the repo's one existing banner —
 * rather than a new pattern: sticky, `role="status"`, `print:hidden`, `z-40`.
 * It differs in carrying an action, because a beta tester with no one-click way
 * to report a bug is a beta tester who doesn't report bugs.
 *
 * **Do not mount this inside a `.material` element.** `backdrop-filter` opens a
 * new stacking context and traps `z-*` on everything inside it (the same trap
 * documented on `InboxHeader`), so a banner tucked into the sticky header would
 * sit under the surfaces it's meant to clear.
 *
 * Dismissal is per-browser and one-way; `<BetaChip>` in the chrome is the
 * permanent mark that survives it.
 */
export function BetaBanner({ onFeedback }: Props) {
  const [dismissed, setDismissed] = useState(hasDismissedBetaBanner);

  if (!BETA || dismissed) return null;

  const dismiss = () => {
    markBetaBannerDismissed();
    setDismissed(true);
  };

  // `sticky top-0 z-40` is a no-op in the Home shell (a flex column whose canvas
  // scrolls, not the page) and load-bearing on the legacy `/inbox`, which scrolls
  // as a page under its own `z-30` header. Same pairing `OfflineBanner` uses.
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="beta-banner"
      className="sticky top-0 z-40 flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-[color:var(--n-200)] bg-[color:var(--n-100)] px-4 py-1.5 text-xs text-[color:var(--n-700)] print:hidden"
    >
      <BetaChip />
      <span>Nevarro is in public beta. Everything is free while we&apos;re here.</span>
      <button
        type="button"
        onClick={onFeedback}
        data-testid="beta-banner-feedback"
        className="font-medium text-[color:var(--accent)] underline underline-offset-2 hover:no-underline"
      >
        Tell us what&apos;s broken
      </button>
      <button
        type="button"
        onClick={dismiss}
        data-testid="beta-banner-dismiss"
        aria-label="Dismiss beta notice"
        className="ml-auto rounded p-0.5 text-[color:var(--n-600)] hover:bg-[color:var(--n-200)] hover:text-[color:var(--n-900)]"
      >
        <X className="h-3.5 w-3.5" aria-hidden />
      </button>
    </div>
  );
}
