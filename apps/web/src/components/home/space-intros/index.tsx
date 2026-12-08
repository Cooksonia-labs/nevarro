import { IntroWalkthrough, type WalkthroughStep } from '../../common/IntroWalkthrough';
import { hasSeenSpaceIntro } from '../../../lib/home/space-intro-seen';
import { spaceById, type SpaceId } from '../spaces';
import { INTELLIGENCE_INTRO } from './intelligence';
import { ASSISTANT_INTRO } from './assistant';
import { LIBRARY_INTRO } from './library';
import { DISCOVER_INTRO } from './discover';
import { MONEY_INTRO } from './money';
import { SETTINGS_INTRO } from './settings';

export interface SpaceIntroDef {
  /** Header eyebrow; `IntroWalkthrough` renders "<eyebrow> · N of M". */
  eyebrow: string;
  /** Label on the button that closes from the last beat. */
  finalCta: string;
  steps: WalkthroughStep[];
}

/**
 * Which spaces explain themselves on first open, and with what.
 *
 * The rail is icon-only, so a space is otherwise a glyph you clicked and a
 * surface you have to reverse-engineer. Stacks proved the fix — one small
 * walkthrough the first time you arrive — and this is that, for the rest.
 *
 * **Two spaces are absent on purpose.** `home` is covered by `HomeGuide`, which
 * already runs once on first landing and whose second beat is the rail map;
 * giving Home a second modal would mean two dialogs on a reader's first
 * fifteen seconds. `stacks` keeps its own `StacksIntro` wiring — it shipped
 * first, owns the `nevarro:stacks:intro-seen` key, and works; rekeying it here
 * would replay a demo existing readers have already dismissed.
 *
 * There is no `Icon` on a def: the glyph comes from `spaceById()`, so the
 * dialog can never drift from the rail it explains.
 */
export const SPACE_INTROS: Partial<Record<SpaceId, SpaceIntroDef>> = {
  intelligence: INTELLIGENCE_INTRO,
  assistant: ASSISTANT_INTRO,
  library: LIBRARY_INTRO,
  discover: DISCOVER_INTRO,
  money: MONEY_INTRO,
  settings: SETTINGS_INTRO,
};

export interface AutoOpenInput {
  space: SpaceId;
  /** First-run must be finished; see the quick guide's identical gate. */
  onboarded: boolean;
  /** `location.hash` — non-empty means the reader was deep-linked. */
  hash: string;
}

/**
 * Should arriving at this space pop its demo?
 *
 * Pulled out of `HomeShell`'s effect so the rule can be tested without standing
 * up auth, a query client and all eight space components. Three ways to say no:
 * the space has no demo, the reader has seen it, or they arrived via a deep
 * link (`/home?space=settings#billing` from the account menu) — a modal thrown
 * over a deep-linked scroll target is worse than no demo, and the header's
 * replay button still reaches it.
 */
export function shouldAutoOpenIntro({ space, onboarded, hash }: AutoOpenInput): boolean {
  if (!onboarded || hash) return false;
  if (!SPACE_INTROS[space]) return false;
  return !hasSeenSpaceIntro(space);
}

export interface SpaceIntroProps {
  /** The space whose demo to show, or null for none. */
  space: SpaceId | null;
  open: boolean;
  onClose: () => void;
}

/**
 * Renders the walkthrough for one space on the shared `IntroWalkthrough` shell.
 *
 * Mount it keyed by `space` so switching spaces restarts at beat 1 rather than
 * resuming a different demo mid-way.
 */
export function SpaceIntro({ space, open, onClose }: SpaceIntroProps) {
  const def = space ? SPACE_INTROS[space] : undefined;
  if (!space || !def) return null;

  return (
    <IntroWalkthrough
      open={open}
      onClose={onClose}
      eyebrow={def.eyebrow}
      Icon={spaceById(space).Icon}
      steps={def.steps}
      finalCta={def.finalCta}
      testIdPrefix={`${space}-intro`}
    />
  );
}
