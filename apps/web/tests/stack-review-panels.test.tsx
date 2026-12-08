import { describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';

const useStacksRollup = vi.fn();
const useStackReview = vi.fn();

vi.mock('@nevarro/hooks', () => ({
  useStacksRollup: () => useStacksRollup(),
  useStackReview: (id: string) => useStackReview(id),
}));

import { StacksRollupPanel } from '../src/components/stacks/StacksRollupPanel';
import { StackReviewPanel } from '../src/components/stacks/StackReviewPanel';

/**
 * The silent-on-failure contract.
 *
 * Stack review is LLM-only and `ANTHROPIC_API_KEY` isn't provisioned yet, so in
 * production today both endpoints 503 and both panels must render *nothing* — the
 * Stacks space has to look exactly as it did before this feature shipped. These
 * tests are the guard on that, since it's the difference between a clean ship and
 * every user seeing a broken box.
 */

const REVIEW = {
  stackId: 's1',
  windowStart: '2026-07-27T00:00:00.000Z',
  topics: [
    { label: 'on-device AI', trend: 'rising', sourceIndices: [0], mentions: 1, newsletterCount: 1 },
  ],
  narrative: 'Local inference got cheap.',
  citations: [
    {
      issueId: 'i1',
      subject: 'The Local Turn',
      senderId: 's1',
      senderName: 'Stratechery',
      domain: 'stratechery.com',
      snippet: '',
      origin: 'library' as const,
    },
  ],
  editionCount: 1,
  generatedAt: '2026-07-27T09:04:00.000Z',
};

const ROLLUP = {
  windowStart: '2026-07-27T00:00:00.000Z',
  topics: [
    {
      label: 'on-device AI',
      trend: 'rising' as const,
      sourceIndices: [],
      mentions: 6,
      newsletterCount: 4,
      stackCount: 3,
      stackTitles: ['Tech', 'Finance', 'Design'],
    },
  ],
  narrative: 'Local inference got cheap.',
  stackCount: 3,
  editionCount: 14,
  generatedAt: '2026-07-27T09:04:00.000Z',
};

/** The states in which the panel must be invisible. */
const SILENT_STATES: [string, unknown][] = [
  ['loading', { data: undefined, isLoading: true, error: null }],
  ['a 503 (feature not configured)', { data: undefined, isLoading: false, error: { status: 503 } }],
  ['a network error', { data: undefined, isLoading: false, error: new Error('offline') }],
];

describe('StacksRollupPanel', () => {
  it.each(SILENT_STATES)('renders nothing during %s', (_label, state) => {
    useStacksRollup.mockReturnValue(state);
    const { container } = render(<StacksRollupPanel />);
    expect(container).toBeEmptyDOMElement();
  });

  it('renders nothing when no stack had a topic', () => {
    useStacksRollup.mockReturnValue({
      data: { ...ROLLUP, topics: [], stackCount: 0 },
      isLoading: false,
      error: null,
    });
    const { container } = render(<StacksRollupPanel />);
    expect(container).toBeEmptyDOMElement();
  });

  it('renders the panel once there is a real rollup', () => {
    useStacksRollup.mockReturnValue({ data: ROLLUP, isLoading: false, error: null });
    const { getByTestId } = render(<StacksRollupPanel />);
    expect(getByTestId('review-panel')).toBeInTheDocument();
  });

  it('shows no citations — merged indices would not resolve', () => {
    useStacksRollup.mockReturnValue({ data: ROLLUP, isLoading: false, error: null });
    const { queryByTestId } = render(<StacksRollupPanel />);
    expect(queryByTestId('review-citations')).not.toBeInTheDocument();
  });
});

describe('StackReviewPanel', () => {
  it.each(SILENT_STATES)('renders nothing during %s', (_label, state) => {
    useStackReview.mockReturnValue(state);
    const { container } = render(<StackReviewPanel stackId="s1" />);
    expect(container).toBeEmptyDOMElement();
  });

  it('renders the panel with its sources once there is a real review', () => {
    useStackReview.mockReturnValue({ data: REVIEW, isLoading: false, error: null });
    const { getByTestId } = render(<StackReviewPanel stackId="s1" />);
    expect(getByTestId('review-panel')).toBeInTheDocument();
    expect(getByTestId('review-citations')).toBeInTheDocument();
  });

  it('passes the stack id through to the query', () => {
    useStackReview.mockReturnValue({ data: REVIEW, isLoading: false, error: null });
    render(<StackReviewPanel stackId="stack-42" />);
    expect(useStackReview).toHaveBeenCalledWith('stack-42');
  });
});
