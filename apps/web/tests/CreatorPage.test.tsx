import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { EntitySearchResult } from '@nevarro/api-client';

const { creatorState, searchState, subscribeSpy } = vi.hoisted(() => ({
  creatorState: {
    data: undefined as EntitySearchResult | undefined,
    isLoading: false,
    isError: false,
  },
  searchState: { data: undefined as EntitySearchResult[] | undefined, isLoading: false },
  subscribeSpy: vi.fn(),
}));

vi.mock('@nevarro/hooks', () => ({
  useCreator: () => creatorState,
  useEntitySearch: () => searchState,
}));

// The logo fetches a favicon; the subscribe hook owns a mutation + a toast.
vi.mock('../src/components/inbox/NewsletterLogo', () => ({ NewsletterLogo: () => null }));
vi.mock('../src/lib/discover/use-discover-subscribe', () => ({
  useDiscoverSubscribe: () => ({
    subscribe: subscribeSpy,
    unsubscribe: vi.fn(),
    pendingId: null,
    portalItem: null,
    confirmPaid: vi.fn(),
    closePortal: vi.fn(),
  }),
}));

import { CreatorPage } from '../src/pages/CreatorPage';

function creator(over: Partial<EntitySearchResult> = {}): EntitySearchResult {
  return {
    id: 'codie-sanchez',
    type: 'creator',
    name: 'Codie Sanchez',
    description: 'Contrarian investing, boring businesses.',
    score: 1,
    topics: ['business', 'investing'],
    image: '',
    website: 'https://codiesanchez.com',
    social: [{ platform: 'twitter', url: 'https://x.com/codie' }],
    publications: [
      {
        id: 'contrarianthinking.com',
        name: 'Contrarian Thinking',
        domain: 'contrarianthinking.com',
        signupUrl: 'https://contrarianthinking.com/',
        platform: 'substack',
        subscribers: 300_000,
      },
    ],
    related: [{ id: 'naval', type: 'creator', name: 'Naval' }],
    domain: '',
    signupUrl: '',
    platform: '',
    category: '',
    subscribers: 0,
    creator: null,
    content: [
      {
        id: 'contrarianthinking.com/p/1',
        title: 'Picking your niche',
        summary: 'How to choose.',
        url: 'https://contrarianthinking.com/p/1',
        publishedAt: '2026-01-02',
      },
    ],
    ...over,
  };
}

function renderAt(id = 'codie-sanchez') {
  return render(
    <MemoryRouter initialEntries={[`/creator/${id}`]}>
      <Routes>
        <Route path="/creator/:id" element={<CreatorPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('CreatorPage', () => {
  beforeEach(() => {
    creatorState.data = undefined;
    creatorState.isLoading = false;
    creatorState.isError = false;
    searchState.data = undefined;
    searchState.isLoading = false;
    subscribeSpy.mockClear();
  });

  /**
   * The whole reason the page exists. Every one of these fields was already on
   * the wire and already fetched by Discover — the card showed a name, a face
   * and a count, and dropped the rest.
   */
  it('shows the bio, the socials and their newsletters', () => {
    creatorState.data = creator();
    renderAt();

    expect(screen.getByRole('heading', { level: 1, name: 'Codie Sanchez' })).toBeInTheDocument();
    expect(screen.getByText('Contrarian investing, boring businesses.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Twitter/ })).toHaveAttribute(
      'href',
      'https://x.com/codie',
    );
    expect(screen.getByRole('link', { name: /Website/ })).toHaveAttribute(
      'href',
      'https://codiesanchez.com',
    );
    expect(screen.getByText('Contrarian Thinking')).toBeInTheDocument();
    expect(screen.getByText('Picking your niche')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Naval' })).toBeInTheDocument();
  });

  /** Someone else's property, republished by us — same treatment as a signup URL. */
  it('marks every outbound link nofollow and noopener', () => {
    creatorState.data = creator();
    const { container } = renderAt();
    for (const a of container.querySelectorAll('a[href^="http"]')) {
      expect(a.getAttribute('rel')).toContain('nofollow');
      expect(a.getAttribute('rel')).toContain('noopener');
      expect(a.getAttribute('target')).toBe('_blank');
    }
  });

  /**
   * The common case, not the edge case. `entity_backfill` mints a catalog
   * creator from an author string alone — no bio, no image, no socials — and
   * only the live Substack pass fills them in. The page has to be worth landing
   * on with a name and a newsletter.
   */
  it('renders a usable page for a creator with no bio and no socials', () => {
    creatorState.data = creator({ description: '', website: '', social: [], content: [] });
    const { container } = renderAt();

    expect(screen.getByRole('heading', { level: 1, name: 'Codie Sanchez' })).toBeInTheDocument();
    expect(screen.getByText('Contrarian Thinking')).toBeInTheDocument();
    // No empty shells: an unlabelled box under someone's name reads as a fault.
    expect(screen.queryByRole('list', { name: 'Links' })).not.toBeInTheDocument();
    expect(screen.queryByText('Recently published')).not.toBeInTheDocument();
    expect(container.querySelectorAll('a[href^="http"]')).toHaveLength(0);
  });

  it('says so when a creator has no newsletter linked', () => {
    creatorState.data = creator({ publications: [] });
    renderAt();
    expect(screen.getByText(/don’t have a newsletter linked/)).toBeInTheDocument();
  });

  it('subscribes through the shared provisioned path', async () => {
    creatorState.data = creator();
    renderAt();

    screen.getByTestId('creator-subscribe-contrarianthinking.com').click();
    expect(subscribeSpy).toHaveBeenCalledTimes(1);
    expect(subscribeSpy.mock.calls[0]?.[0]).toMatchObject({
      id: 'contrarianthinking.com',
      name: 'Contrarian Thinking',
      domain: 'contrarianthinking.com',
    });
  });

  /**
   * `/creators/{id}` reads the catalog graph merged with persisted entities, so
   * a creator surfaced by the *live* pass can 404 on a link that worked when the
   * card rendered. Re-running their name rebuilds the live graph.
   */
  it('falls back to a name search when the id misses', () => {
    creatorState.isError = true;
    searchState.data = [creator()];
    renderAt();
    expect(screen.getByRole('heading', { level: 1, name: 'Codie Sanchez' })).toBeInTheDocument();
  });

  it('offers a way back when neither lookup finds them', () => {
    creatorState.isError = true;
    searchState.data = [];
    renderAt('nobody');
    expect(screen.getByText(/couldn’t find that creator/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to Discover' })).toHaveAttribute(
      'href',
      '/home?space=discover',
    );
  });
});
