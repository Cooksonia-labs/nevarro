import { useStacksRollup } from '@nevarro/hooks';
import { ReviewPanel } from './ReviewPanel';

/**
 * "What's happening across your stacks" — the rollup atop the Stacks space.
 *
 * Renders nothing while loading, on any error (including the 503 that means
 * `ANTHROPIC_API_KEY` isn't set yet), or when no stack had anything to report.
 * The panel is additive: an unconfigured install must see the Stacks space
 * exactly as it looked before this feature shipped, so there's no skeleton and no
 * error state here on purpose. A reader who has never heard of stack review
 * shouldn't be told it failed.
 *
 * Rollup chips carry no citations — indices are per-stack-review, so they'd be
 * meaningless merged. The per-stack cards are where sources live.
 */
export function StacksRollupPanel() {
  const rollupQuery = useStacksRollup();
  const rollup = rollupQuery.data;
  if (!rollup) return null;

  return (
    <ReviewPanel
      // Distinct from the per-stack card's eyebrow on purpose — the two panels are
      // visually identical otherwise, and "what's happening" twice on one screen
      // reads as a duplicate rather than two different scopes.
      eyebrow="Across your stacks · this week"
      topics={rollup.topics}
      narrative={rollup.narrative}
      generatedAt={rollup.generatedAt}
      stackCount={rollup.stackCount}
    />
  );
}
