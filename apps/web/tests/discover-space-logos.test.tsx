import { describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { Recommendation } from '@nevarro/api-client';

/**
 * The Discover "For you" tiles must show each newsletter's real logo (the
 * shared `NewsletterLogo` image the catalog + onboarding surfaces use), not the
 * initials-only chip — regression guard for that swap. The logo is served from
 * our own `/logo` proxy (never a third-party favicon service directly), so the
 * src points at the API origin.
 */
function rec(
  senderId: string,
  fromName: string,
  domain: string,
  components: Partial<Recommendation['components']> = {},
): Recommendation {
  return {
    senderId,
    sender: { id: senderId, fromName, fromEmail: `hi@${domain}`, domain, category: null },
    isEditorial: false,
    editorialBlurb: null,
    score: 1,
    components: { cf: 0, content: 0, editorial: 0, popularity: 0, ...components },
  };
}

const RECS: Recommendation[] = [
  rec('s1', 'Stratechery', 'stratechery.com', { cf: 0.9 }),
  rec('s2', 'Money Stuff', 'bloomberg.com', { content: 0.7 }),
  // cold-start popularity backfill pick
  rec('s3', 'Platformer', 'platformer.news', { popularity: 0.8 }),
];

const { recsState, feedbackMutate } = vi.hoisted(() => ({
  recsState: {
    data: undefined as { items: Recommendation[] } | undefined,
    isLoading: false,
    isError: false,
  },
  feedbackMutate: vi.fn(),
}));

vi.mock('@nevarro/hooks', () => ({
  useRecommendations: () => ({ ...recsState, refetch: vi.fn() }),
  // The creators row sits above the tiles. Empty here so this test stays about
  // the tiles; `CreatorsRow.test.tsx` covers the row itself.
  usePopularCreators: () => ({ data: [], isLoading: false }),
  useRecommendationFeedback: () => ({ mutate: feedbackMutate, isPending: false }),
  useSubscribe: () => ({ mutate: vi.fn(), isPending: false }),
  // NewsletterInfoCard (the hover "about" card) calls this unconditionally.
  useNewsletterAbout: () => ({ data: undefined }),
  // The "Add to stack" dialog mounts (closed) inside each tile.
  useStacks: () => ({ data: { stacks: [] }, isLoading: false }),
  useAddToAnyStack: () => ({ mutate: vi.fn(), isPending: false }),
  useCreateStack: () => ({ mutate: vi.fn(), isPending: false, reset: vi.fn() }),
  // The "Explore stacks" community section renders below the tiles.
  useExploreStacks: () => ({ data: { stacks: [] }, isLoading: false }),
  // The source catalogue renders below the recommendation tiles. Empty here so
  // this test stays about the tiles; `SourcesGrid.test.tsx` covers the grid.
  useSources: () => ({
    data: { items: [], nextCursor: null },
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  }),
  useSubscribeToSource: () => ({ mutate: vi.fn(), isPending: false }),
  useAckSourceVerification: () => ({ mutate: vi.fn(), isPending: false }),
  // `SourcesGrid` calls this for the status modal. No modal is open here, so
  // there is nothing to return.
  useSourceSubscription: () => ({ data: undefined }),
}));

vi.mock('../src/lib/toast', () => ({ useToast: () => ({ showToast: vi.fn() }) }));

// The cheaper-alternatives strip pulls its own hooks and is covered elsewhere;
// stub it so this test stays focused on the recommendation tiles.
vi.mock('../src/components/home/CheaperAlternatives', () => ({ CheaperAlternatives: () => null }));

import { DiscoverSpace } from '../src/components/home/DiscoverSpace';

function renderDiscover() {
  return render(
    <MemoryRouter>
      <DiscoverSpace />
    </MemoryRouter>,
  );
}

describe('DiscoverSpace logos', () => {
  it('renders a logo image per recommendation, proxied through our origin and keyed on the sender domain', () => {
    recsState.data = { items: RECS };
    const { container } = renderDiscover();

    const imgs = Array.from(container.querySelectorAll('img'));
    expect(imgs).toHaveLength(RECS.length);
    expect(imgs.map((i) => i.getAttribute('src'))).toEqual([
      'http://localhost:3000/logo?domain=stratechery.com&sz=128',
      'http://localhost:3000/logo?domain=bloomberg.com&sz=128',
      'http://localhost:3000/logo?domain=platformer.news&sz=128',
    ]);
  });

  it('still labels the popularity backfill pick (no read signal → "Popular right now")', () => {
    recsState.data = { items: RECS };
    const { getByText } = renderDiscover();
    expect(getByText('Popular right now')).toBeTruthy();
  });
});
