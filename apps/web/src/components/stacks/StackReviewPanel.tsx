import { useStackReview } from '@nevarro/hooks';
import { ReviewPanel } from './ReviewPanel';

/**
 * One stack's review, on its detail page.
 *
 * Same silent-on-failure contract as `StacksRollupPanel`: no skeleton, no error
 * state, nothing at all unless there's a real review to show. See that file for
 * why.
 *
 * Unlike the rollup, this one shows citations — the editions behind the narrative
 * are per-review here, so the `[n]` markers actually resolve.
 */
export function StackReviewPanel({ stackId }: { stackId: string }) {
  const reviewQuery = useStackReview(stackId);
  const review = reviewQuery.data;
  if (!review) return null;

  return (
    <ReviewPanel
      eyebrow="What's happening · this week"
      topics={review.topics}
      narrative={review.narrative}
      citations={review.citations}
      generatedAt={review.generatedAt}
    />
  );
}
