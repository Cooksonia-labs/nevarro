import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { IntelligenceItem, IntelligenceStory } from '@nevarro/api-client';

const { feedState } = vi.hoisted(() => ({
  feedState: {
    data: undefined as
      | { items: IntelligenceItem[]; stories?: IntelligenceStory[]; configured: boolean }
      | undefined,
    isLoading: false,
    isError: false,
  },
}));

const refetch = vi.fn();
vi.mock('@nevarro/hooks', () => ({
  useIntelligenceFeed: () => ({ ...feedState, refetch }),
}));

import { IntelligenceSpace } from '../src/components/intelligence/IntelligenceSpace';
import { ImportanceMeter } from '../src/components/intelligence/ImportanceMeter';

function item(over: Partial<IntelligenceItem> = {}): IntelligenceItem {
  return {
    issueId: 'i1',
    headline: 'Boeing moves 737 fuselage work to a second supplier',
    summary: 'Boeing is shifting roughly 15% of production from Q3.',
    keyPoints: ['About 15% of output moves in Q3'],
    entities: ['Boeing'],
    actionItems: [],
    category: 'business',
    importanceScore: 9,
    subject: 'Supplier update',
    senderName: 'Aviation Week',
    senderDomain: 'aviationweek.com',
    receivedAt: '2026-08-01T07:30:00.000Z',
    readTimeSeconds: 420,
    ...over,
  };
}

describe('IntelligenceSpace', () => {
  beforeEach(() => {
    feedState.data = { items: [item()], configured: true };
    feedState.isLoading = false;
    feedState.isError = false;
    refetch.mockReset();
  });

  it('renders a card per story, leading with headline, summary and source', () => {
    render(<IntelligenceSpace onOpenReader={vi.fn()} onOpenSpace={vi.fn()} />);

    expect(screen.getByTestId('intelligence-feed')).toBeInTheDocument();
    expect(screen.getByTestId('intelligence-card-i1')).toBeInTheDocument();
    expect(
      screen.getByText('Boeing moves 737 fuselage work to a second supplier'),
    ).toBeInTheDocument();
    expect(screen.getByText('Aviation Week')).toBeInTheDocument();
  });

  /**
   * The point of the redesign. Every card used to render its headline, summary,
   * every key point and a boxed action list at once; twenty of those is a wall.
   * The scan line is now a constant height whatever an edition contains.
   */
  it('keeps key points and actions out of the scan line until asked', () => {
    feedState.data = {
      items: [item({ actionItems: ['Register by Wednesday'] })],
      configured: true,
    };
    render(<IntelligenceSpace onOpenReader={vi.fn()} onOpenSpace={vi.fn()} />);

    expect(screen.queryByText('About 15% of output moves in Q3')).toBeNull();
    expect(screen.queryByText('Worth doing')).toBeNull();
    expect(screen.queryByText('Register by Wednesday')).toBeNull();

    fireEvent.click(screen.getByTestId('intelligence-detail-i1'));

    expect(screen.getByText('About 15% of output moves in Q3')).toBeInTheDocument();
    expect(screen.getByText('Worth doing')).toBeInTheDocument();
    expect(screen.getByText('Register by Wednesday')).toBeInTheDocument();
  });

  it('renders expanded key points as a real list, not styled divs', () => {
    render(<IntelligenceSpace onOpenReader={vi.fn()} onOpenSpace={vi.fn()} />);
    fireEvent.click(screen.getByTestId('intelligence-detail-i1'));
    const list = screen.getByRole('list');
    expect(list.tagName).toBe('UL');
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
  });

  it('offers no disclosure when an edition has no detail to show', () => {
    feedState.data = { items: [item({ keyPoints: [], actionItems: [] })], configured: true };
    render(<IntelligenceSpace onOpenReader={vi.fn()} onOpenSpace={vi.fn()} />);
    expect(screen.queryByTestId('intelligence-detail-i1')).toBeNull();
  });

  describe('grouped stories', () => {
    const lead = item({ issueId: 'jobs-a', headline: 'US job growth beats forecasts' });
    const other = item({
      issueId: 'jobs-b',
      headline: 'Payrolls surge past expectations',
      senderName: 'Juno News',
      senderDomain: 'junonews.com',
    });

    it('names how many newsletters covered a cross-newsletter story', () => {
      feedState.data = {
        items: [lead],
        stories: [{ lead, alsoIn: [other], senderCount: 2 }],
        configured: true,
      };
      render(<IntelligenceSpace onOpenReader={vi.fn()} onOpenSpace={vi.fn()} />);

      expect(screen.getByText('2 newsletters')).toBeInTheDocument();
      // One card, not two — the whole point of grouping.
      expect(screen.queryByTestId('intelligence-card-jobs-b')).toBeNull();
    });

    /**
     * `senderCount` is computed from sender *domains* server-side because one
     * publication can own several sender rows. When a single newsletter ran the
     * story twice the card must say so, not claim two newsletters.
     */
    it('does not claim two newsletters when one ran the story twice', () => {
      const sameSender = item({ issueId: 'jobs-b', headline: 'Payrolls surge past expectations' });
      feedState.data = {
        items: [lead],
        stories: [{ lead, alsoIn: [sameSender], senderCount: 1 }],
        configured: true,
      };
      render(<IntelligenceSpace onOpenReader={vi.fn()} onOpenSpace={vi.fn()} />);

      expect(screen.queryByText(/newsletters/)).toBeNull();
      expect(screen.getByText('· 2 editions')).toBeInTheDocument();
    });

    it('reaches the other editions from the disclosure', () => {
      const onOpenReader = vi.fn();
      feedState.data = {
        items: [lead],
        stories: [{ lead, alsoIn: [other], senderCount: 2 }],
        configured: true,
      };
      render(<IntelligenceSpace onOpenReader={onOpenReader} onOpenSpace={vi.fn()} />);

      fireEvent.click(screen.getByTestId('intelligence-detail-jobs-a'));
      fireEvent.click(screen.getByText('Payrolls surge past expectations'));
      expect(onOpenReader).toHaveBeenCalledWith('jobs-b');
    });

    /**
     * web and api deploy as separate Railway services, so a newer bundle can
     * briefly meet an API that predates grouping. One card per edition is the
     * right degradation; an empty feed is not.
     */
    it('falls back to one card per edition when the API sends no stories', () => {
      feedState.data = { items: [lead, other], configured: true };
      render(<IntelligenceSpace onOpenReader={vi.fn()} onOpenSpace={vi.fn()} />);

      expect(screen.getByTestId('intelligence-card-jobs-a')).toBeInTheDocument();
      expect(screen.getByTestId('intelligence-card-jobs-b')).toBeInTheDocument();
    });
  });

  it('opens the reader for an edition', () => {
    const onOpenReader = vi.fn();
    render(<IntelligenceSpace onOpenReader={onOpenReader} onOpenSpace={vi.fn()} />);
    fireEvent.click(screen.getByTestId('intelligence-read-i1'));
    expect(onOpenReader).toHaveBeenCalledWith('i1');
  });

  it('shows a loading state', () => {
    feedState.isLoading = true;
    feedState.data = undefined;
    render(<IntelligenceSpace onOpenReader={vi.fn()} onOpenSpace={vi.fn()} />);
    expect(screen.queryByTestId('intelligence-feed')).toBeNull();
  });

  it('offers a retry when the feed errors', () => {
    feedState.isError = true;
    feedState.data = undefined;
    render(<IntelligenceSpace onOpenReader={vi.fn()} onOpenSpace={vi.fn()} />);
    expect(screen.getByText('Couldn’t load your intelligence feed')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('intelligence-retry'));
    expect(refetch).toHaveBeenCalledOnce();
  });

  /**
   * "Off" and "nothing yet" must read differently. The API returns
   * `configured: false` rather than a 503 specifically so this space can tell
   * the user which is true instead of rendering as broken.
   */
  it('distinguishes an unconfigured pipeline from an empty day', () => {
    feedState.data = { items: [], configured: false, windowHours: 36 };
    const { unmount } = render(<IntelligenceSpace onOpenReader={vi.fn()} onOpenSpace={vi.fn()} />);
    expect(screen.getByText('Intelligence isn’t switched on yet')).toBeInTheDocument();
    // Nothing to do about it, so no CTA is offered.
    expect(screen.queryByText('Find newsletters →')).toBeNull();
    // And it must not imply work is underway — nothing is being generated.
    expect(screen.queryByText(/warming up/i)).toBeNull();
    unmount();

    feedState.data = { items: [], configured: true, windowHours: 36 };
    render(<IntelligenceSpace onOpenReader={vi.fn()} onOpenSpace={vi.fn()} />);
    expect(screen.getByText('Nothing yet today')).toBeInTheDocument();
    expect(screen.getByText('Find newsletters →')).toBeInTheDocument();
  });

  // An empty day is usually the rolling window, not a fault. The copy names the
  // window, and takes it from the response so it cannot drift from the server.
  it('names the feed window it was given, rather than a hardcoded number', () => {
    feedState.data = { items: [], configured: true, windowHours: 12 };
    render(<IntelligenceSpace onOpenReader={vi.fn()} onOpenSpace={vi.fn()} />);
    expect(screen.getByText(/last 12 hours/i)).toBeInTheDocument();
  });

  it('routes the empty-state CTA into Discover', () => {
    feedState.data = { items: [], configured: true };
    const onOpenSpace = vi.fn();
    render(<IntelligenceSpace onOpenReader={vi.fn()} onOpenSpace={onOpenSpace} />);
    fireEvent.click(screen.getByText('Find newsletters →'));
    expect(onOpenSpace).toHaveBeenCalledWith('discover');
  });
});

describe('ImportanceMeter', () => {
  it('exposes the score to assistive tech as one label', () => {
    render(<ImportanceMeter score={9} />);
    expect(screen.getByRole('img', { name: 'Importance 9 out of 10' })).toBeInTheDocument();
  });

  it('clamps out-of-range scores rather than drawing a broken bar', () => {
    const { unmount } = render(<ImportanceMeter score={42} />);
    expect(screen.getByRole('img', { name: 'Importance 10 out of 10' })).toBeInTheDocument();
    unmount();

    render(<ImportanceMeter score={-3} />);
    expect(screen.getByRole('img', { name: 'Importance 0 out of 10' })).toBeInTheDocument();
  });

  /**
   * The colour lives on non-text marks only. Tinted *text* on the `--n-100` card
   * fill misses AA — the pair `apps/web/tests/contrast.test.ts` guards.
   */
  it('keeps the tone off text and on the non-text marks', () => {
    const { container } = render(<ImportanceMeter score={9} />);

    // The tone is applied, but only ever as a background on a mark…
    const tinted = container.querySelectorAll('[style*="var(--danger)"]');
    expect(tinted.length).toBeGreaterThan(0);
    for (const el of tinted) {
      expect(el.getAttribute('style')).toContain('background');
      expect(el.textContent).toBe('');
    }

    // …and never as a Tailwind text colour, which is what would fail the audit.
    expect(container.innerHTML).not.toContain('text-[color:var(--danger)]');
    expect(container.innerHTML).not.toContain('text-[color:var(--spend)]');
    expect(container.innerHTML).not.toContain('text-[color:var(--success)]');
  });
});
