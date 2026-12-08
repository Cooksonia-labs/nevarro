import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { ReviewCitation, ReviewTopic, RollupTopic } from '@nevarro/api-client';
import { ReviewPanel } from '../src/components/stacks/ReviewPanel';

/**
 * The panel's job is to be honest and quiet: show only what a review actually
 * established, and render nothing at all when there's nothing to say.
 */

function topic(over: Partial<ReviewTopic> = {}): ReviewTopic {
  return {
    label: 'on-device AI',
    trend: 'rising',
    sourceIndices: [0],
    mentions: 1,
    newsletterCount: 1,
    ...over,
  };
}

function citation(over: Partial<ReviewCitation> = {}): ReviewCitation {
  return {
    issueId: 'i1',
    subject: 'The Local Turn',
    senderId: 's1',
    senderName: 'Stratechery',
    domain: 'stratechery.com',
    snippet: '',
    origin: 'library',
    ...over,
  };
}

function renderPanel(props: Partial<React.ComponentProps<typeof ReviewPanel>> = {}) {
  return render(
    <ReviewPanel
      eyebrow="What's happening · this week"
      topics={[topic()]}
      narrative="Local inference got cheap."
      {...props}
    />,
  );
}

describe('ReviewPanel', () => {
  it('renders the eyebrow, chips, and narrative', () => {
    renderPanel();
    expect(screen.getByText("What's happening · this week")).toBeInTheDocument();
    expect(screen.getByTestId('topic-chip')).toBeInTheDocument();
    expect(screen.getByTestId('review-narrative')).toHaveTextContent('Local inference got cheap.');
  });

  it('renders NOTHING when there are no topics', () => {
    // The panel is additive — a quiet week must look like the feature isn't there,
    // not like an empty box.
    const { container } = renderPanel({ topics: [] });
    expect(container).toBeEmptyDOMElement();
  });

  it('omits the narrative element when the narrative is empty', () => {
    renderPanel({ narrative: '' });
    expect(screen.queryByTestId('review-narrative')).not.toBeInTheDocument();
  });

  it('lists only the editions a topic actually cites', () => {
    // Grounding can span 24 editions; the sources list is what the claims rest on.
    renderPanel({
      topics: [topic({ sourceIndices: [0, 2] })],
      citations: [
        citation({ senderName: 'Stratechery' }),
        citation({ senderName: 'Uncited Weekly', issueId: 'i2' }),
        citation({ senderName: 'Platformer', issueId: 'i3' }),
      ],
    });
    expect(screen.getByText('Stratechery')).toBeInTheDocument();
    expect(screen.getByText('Platformer')).toBeInTheDocument();
    expect(screen.queryByText('Uncited Weekly')).not.toBeInTheDocument();
  });

  it('labels a catalog-origin source so it is not mistaken for received mail', () => {
    renderPanel({
      topics: [topic({ sourceIndices: [0] })],
      citations: [citation({ origin: 'catalog' })],
    });
    expect(screen.getByText('from the catalog')).toBeInTheDocument();
  });

  it('does not label a library-origin source', () => {
    renderPanel({ topics: [topic({ sourceIndices: [0] })], citations: [citation()] });
    expect(screen.queryByText('from the catalog')).not.toBeInTheDocument();
  });

  it('omits the sources list when no citation is cited', () => {
    renderPanel({ topics: [topic({ sourceIndices: [5] })], citations: [citation()] });
    expect(screen.queryByTestId('review-citations')).not.toBeInTheDocument();
  });

  it('shows an "as of" line for a real timestamp', () => {
    renderPanel({ generatedAt: '2026-07-27T09:04:00.000Z' });
    expect(screen.getByText(/Reviewed as of/)).toBeInTheDocument();
  });

  it('hides the "as of" line for the epoch placeholder', () => {
    // An empty review carries generatedAt = epoch; claiming "reviewed as of
    // Jan 1 1970" would be worse than saying nothing.
    renderPanel({ generatedAt: new Date(0).toISOString() });
    expect(screen.queryByText(/Reviewed as of/)).not.toBeInTheDocument();
  });

  it('shows the stack count only on the rollup', () => {
    renderPanel({ stackCount: 3 });
    expect(screen.getByText('3 stacks')).toBeInTheDocument();
  });

  it('passes rollup stack counts through to the chip', () => {
    const rollupTopic: RollupTopic = {
      ...topic({ mentions: 6, newsletterCount: 4 }),
      stackCount: 3,
      stackTitles: ['Tech', 'Finance', 'Design'],
    };
    renderPanel({ topics: [rollupTopic], stackCount: 3 });
    expect(screen.getByTestId('topic-chip')).toHaveAccessibleName(
      /6 mentions · 4 newsletters · 3 stacks/,
    );
  });

  it('shows stack spread on a rollup chip and newsletter spread on a per-stack chip', () => {
    // Spelled out, not "3 st" — an earlier pass abbreviated this into nonsense.
    const rollupTopic: RollupTopic = { ...topic(), stackCount: 3, stackTitles: [] };
    const { unmount } = renderPanel({ topics: [rollupTopic] });
    expect(screen.getByText('in 3 stacks')).toBeInTheDocument();
    unmount();

    renderPanel({ topics: [topic({ newsletterCount: 2 })] });
    expect(screen.getByText('in 2 newsletters')).toBeInTheDocument();
  });

  it('singularizes the spread label', () => {
    renderPanel({ topics: [topic({ newsletterCount: 1 })] });
    expect(screen.getByText('in 1 newsletter')).toBeInTheDocument();
  });
});

describe('TopicChip trend treatment', () => {
  it.each([
    ['rising', /rising/],
    ['new', /new this week/],
    ['steady', /steady/],
    ['falling', /cooling off/],
  ] as const)('carries the %s trend as a word, not just a colour', (trend, matcher) => {
    // Colour alone would fail both a screen reader and monochrome rendering.
    renderPanel({ topics: [topic({ trend })] });
    const chip = screen.getByTestId('topic-chip');
    expect(chip).toHaveAttribute('data-trend', trend);
    expect(chip).toHaveAccessibleName(matcher);
  });

  it('pluralizes counts correctly', () => {
    renderPanel({ topics: [topic({ mentions: 1, newsletterCount: 1 })] });
    expect(screen.getByTestId('topic-chip')).toHaveAccessibleName(/1 mention · 1 newsletter/);
  });
});
