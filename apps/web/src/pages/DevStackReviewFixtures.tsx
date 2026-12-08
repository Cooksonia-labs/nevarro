import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { stackReviewQueryKey, stacksRollupQueryKey } from '@nevarro/hooks';
import type { ReviewCitation, StackReview, StacksRollup } from '@nevarro/api-client';
import { setThemePreference } from '../lib/theme';
import { StacksRollupPanel } from '../components/stacks/StacksRollupPanel';
import { StackReviewPanel } from '../components/stacks/StackReviewPanel';

/**
 * Deterministic fixture for the Stack Review panels, so both can be styled,
 * screenshotted, and eyeballed without an `ANTHROPIC_API_KEY`, an API, or a
 * session. Public /dev route, same idiom as the other `/dev/*-fixtures` pages.
 *
 *   ?theme=light|dark    theme to render
 *
 * This exists because the feature is LLM-only and the key isn't provisioned yet:
 * in production both panels render nothing (the endpoints 503), so without a
 * fixture there'd be no way to see the UI at all before shipping it.
 *
 * Both panels read through their real hooks, so rather than thread test-only
 * props through them, the fixture seeds React Query's cache under each hook's own
 * key — the components take their ordinary path and the output is identical every
 * run. It renders every trend state and both citation origins on purpose: those
 * are the branches worth looking at.
 */

const STACK_ID = 'fixture-stack';

function citation(over: Partial<ReviewCitation>): ReviewCitation {
  return {
    issueId: over.issueId ?? 'issue-1',
    subject: 'An edition',
    senderId: over.senderId ?? 'sender-1',
    senderName: 'A newsletter',
    domain: 'example.com',
    snippet: '',
    origin: 'library',
    receivedAt: '2026-07-27T09:00:00.000Z',
    ...over,
  };
}

const CITATIONS: ReviewCitation[] = [
  citation({
    issueId: 'i1',
    senderId: 's1',
    senderName: 'Stratechery',
    domain: 'stratechery.com',
    subject: 'The Local Turn',
  }),
  citation({
    issueId: 'i2',
    senderId: 's2',
    senderName: 'Platformer',
    domain: 'platformer.news',
    subject: 'Small models, big week',
  }),
  citation({
    issueId: 'i3',
    senderId: 's3',
    senderName: 'Daring Fireball',
    domain: 'daringfireball.net',
    subject: 'On that camera leak',
    origin: 'catalog',
  }),
  citation({
    issueId: 'i4',
    senderId: 's1',
    senderName: 'Stratechery',
    domain: 'stratechery.com',
    subject: 'Inference economics',
  }),
  // Grounded but uncited — proves the panel lists sources behind topics, not the
  // whole retrieved corpus.
  citation({
    issueId: 'i5',
    senderId: 's4',
    senderName: 'Money Stuff',
    domain: 'bloomberg.com',
    subject: 'Everything is securities fraud',
  }),
];

const REVIEW: StackReview = {
  stackId: STACK_ID,
  windowStart: '2026-07-27T00:00:00.000Z',
  topics: [
    {
      label: 'on-device AI',
      trend: 'rising',
      sourceIndices: [0, 1, 3],
      mentions: 3,
      newsletterCount: 2,
    },
    {
      label: 'iPhone 18 launch',
      trend: 'new',
      sourceIndices: [2],
      mentions: 1,
      newsletterCount: 1,
    },
    {
      label: 'inference costs',
      trend: 'steady',
      sourceIndices: [3],
      mentions: 1,
      newsletterCount: 1,
    },
    {
      label: 'layoffs',
      trend: 'falling',
      sourceIndices: [1],
      mentions: 1,
      newsletterCount: 1,
    },
  ],
  narrative:
    'On-device AI dominated the week — Stratechery and Platformer both framed cheap local inference as a platform shift, while the iPhone 18 leak drew more skepticism than excitement.',
  citations: CITATIONS,
  editionCount: 5,
  generatedAt: '2026-07-27T09:04:00.000Z',
};

const ROLLUP: StacksRollup = {
  windowStart: '2026-07-27T00:00:00.000Z',
  topics: [
    {
      label: 'on-device AI',
      trend: 'rising',
      sourceIndices: [],
      mentions: 6,
      newsletterCount: 4,
      stackCount: 3,
      stackTitles: ['Tech reading', 'Finance', 'Design'],
    },
    {
      label: 'iPhone 18 launch',
      trend: 'new',
      sourceIndices: [],
      mentions: 2,
      newsletterCount: 2,
      stackCount: 1,
      stackTitles: ['Tech reading'],
    },
    {
      label: 'Fed rate cuts',
      trend: 'steady',
      sourceIndices: [],
      mentions: 3,
      newsletterCount: 2,
      stackCount: 1,
      stackTitles: ['Finance'],
    },
  ],
  narrative:
    'On-device AI dominated the week — Stratechery and Platformer both framed cheap local inference as a platform shift, while the iPhone 18 leak drew more skepticism than excitement.',
  stackCount: 3,
  editionCount: 14,
  generatedAt: '2026-07-27T09:04:00.000Z',
};

export function DevStackReviewFixturesPage() {
  const [params] = useSearchParams();
  const theme = params.get('theme') === 'dark' ? 'dark' : 'light';
  const queryClient = useQueryClient();
  const [seeded, setSeeded] = useState(false);

  useEffect(() => {
    setThemePreference(theme);
  }, [theme]);

  useEffect(() => {
    queryClient.setQueryData(stacksRollupQueryKey(), ROLLUP);
    queryClient.setQueryData(stackReviewQueryKey(STACK_ID), REVIEW);
    setSeeded(true);
  }, [queryClient]);

  // Wait for the seed so the panels never flash their null (no-data) state, which
  // would make a screenshot baseline flaky.
  if (!seeded) return null;

  return (
    <div className="min-h-screen bg-[color:var(--bg)]">
      <div className="mx-auto max-w-[860px] px-6 py-10 sm:px-10">
        <h1 className="mb-8 text-xs font-bold uppercase tracking-wider text-[color:var(--text-muted)]">
          Stack review fixtures
        </h1>

        <div data-testid="fixture-rollup">
          <StacksRollupPanel />
        </div>

        <div data-testid="fixture-stack-review">
          <StackReviewPanel stackId={STACK_ID} />
        </div>
      </div>
    </div>
  );
}
