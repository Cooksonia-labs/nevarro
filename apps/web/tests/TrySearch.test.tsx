import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import type { LiveSearchStatus, NewsletterSearchResult } from '@nevarro/api-client';

const { state } = vi.hoisted(() => ({
  state: {
    data: undefined as NewsletterSearchResult[] | undefined,
    liveStatus: 'ok' as LiveSearchStatus,
    isLoading: false,
    isError: false,
    lastQuery: '',
  },
}));

// The hook returns the whole envelope; tests keep setting a bare array and the
// mock wraps it, so `liveStatus` is a separate knob rather than something every
// existing case has to restate.
vi.mock('@nevarro/hooks', () => ({
  usePublicNewsletterSearch: (query: string) => {
    state.lastQuery = query;
    return {
      data: state.data
        ? { query, count: state.data.length, results: state.data, liveStatus: state.liveStatus }
        : undefined,
      isLoading: state.isLoading,
      isError: state.isError,
    };
  },
}));

import { TrySearch } from '../src/pages/marketing/try-search';
import { LanguageProvider } from '../src/lib/i18n/language';

const RESULT = (
  id: string,
  over: Partial<NewsletterSearchResult> = {},
): NewsletterSearchResult => ({
  id,
  name: id,
  domain: `${id}.com`,
  signupUrl: `https://${id}.com/`,
  provider: 'substack',
  category: 'tech',
  description: 'A newsletter.',
  region: 'Global',
  subscribers: 42_000,
  hot: false,
  score: 1,
  subscribed: false,
  paid: false,
  plans: [],
  ...over,
});

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{`${location.pathname}${location.search}`}</div>;
}

function renderTrySearch() {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <Routes>
        <Route
          path="*"
          element={
            <LanguageProvider>
              <TrySearch />
              <LocationProbe />
            </LanguageProvider>
          }
        />
      </Routes>
    </MemoryRouter>,
  );
}

async function typeQuery(value: string) {
  fireEvent.change(screen.getByLabelText('Search newsletters — live demo'), {
    target: { value },
  });
  // Wait out the 250ms debounce so the hook sees the query.
  await new Promise((r) => setTimeout(r, 300));
}

describe('TrySearch', () => {
  beforeEach(() => {
    state.data = undefined;
    state.liveStatus = 'ok';
    state.isLoading = false;
    state.isError = false;
    state.lastQuery = '';
    sessionStorage.clear();
    localStorage.clear();
  });

  it('renders statically with no query and no results panel', () => {
    renderTrySearch();
    expect(screen.getByText('Find your next favorite newsletter')).toBeInTheDocument();
    expect(screen.queryByTestId('try-search-results')).not.toBeInTheDocument();
    expect(state.lastQuery).toBe('');
  });

  it('shows results for a typed query', async () => {
    state.data = [RESULT('techmeme'), RESULT('platformer', { hot: true, paid: true })];
    renderTrySearch();
    await typeQuery('tech');
    expect(state.lastQuery).toBe('tech');
    expect(screen.getByTestId('try-search-results')).toBeInTheDocument();
    expect(screen.getByText('techmeme')).toBeInTheDocument();
    expect(screen.getByText('Paid')).toBeInTheDocument();
    expect(screen.getAllByText('42k readers')).toHaveLength(2);
  });

  // The landing demo is most people's first look at the product, and a row with
  // initials where a logo should be reads as a broken result. Each row must ask
  // the proxy for a real mark, keyed on the result's own domain.
  it('renders a logo per result, proxied through our own origin', async () => {
    state.data = [RESULT('techmeme'), RESULT('platformer')];
    renderTrySearch();
    await typeQuery('tech');

    // The mark is decorative (`alt=""`), so it has no `img` role to query by.
    const imgs = screen.getByTestId('try-search-results').querySelectorAll('img');
    expect([...imgs].map((i) => i.getAttribute('src'))).toEqual([
      'http://localhost:3000/logo?domain=techmeme.com&sz=128',
      'http://localhost:3000/logo?domain=platformer.com&sz=128',
    ]);
  });

  it('shows the author when the catalog knows one', async () => {
    state.data = [RESULT('moneystuff', { author: 'Matt Levine' }), RESULT('techmeme')];
    renderTrySearch();
    await typeQuery('levine');
    const results = within(screen.getByTestId('try-search-results'));
    expect(results.getByText('by Matt Levine')).toBeInTheDocument();
    // Author-less rows just omit the line.
    expect(results.getAllByText(/^by /)).toHaveLength(1);
  });

  it('a topic chip fills the query', async () => {
    state.data = [RESULT('carbon-brief')];
    renderTrySearch();
    fireEvent.click(screen.getByRole('button', { name: 'climate' }));
    await new Promise((r) => setTimeout(r, 300));
    expect(state.lastQuery).toBe('climate');
  });

  it('subscribe stashes the intent and routes to signup', async () => {
    state.data = [RESULT('thediff')];
    renderTrySearch();
    await typeQuery('finance');
    fireEvent.click(screen.getByTestId('try-subscribe-thediff'));
    expect(screen.getByTestId('location').textContent).toBe('/signup?subscribe=thediff');
    expect(sessionStorage.getItem('nevarro:pending-subscribe')).toContain('"id":"thediff"');
  });

  it('falls back gracefully when the service is unreachable', async () => {
    state.isError = true;
    renderTrySearch();
    await typeQuery('anything');
    expect(screen.getByTestId('try-search-unavailable')).toBeInTheDocument();
    expect(screen.getByText('Get Nevarro free')).toBeInTheDocument();
  });

  it('an empty list from a failed live leg is not "no matches"', async () => {
    // The request succeeded, so `isError` is false — but the live leg never
    // answered, so we know nothing about what exists. Claiming there are no
    // matching newsletters would be a lie, and it is the state a visitor hit
    // whenever a Substack page timed out.
    state.data = [];
    state.liveStatus = 'unavailable';
    renderTrySearch();
    await typeQuery('orienteering');
    expect(screen.getByTestId('try-search-unavailable')).toBeInTheDocument();
    expect(screen.queryByText(/No newsletters match/i)).not.toBeInTheDocument();
  });

  it('an empty list from a healthy live leg IS "no matches"', async () => {
    state.data = [];
    state.liveStatus = 'ok';
    renderTrySearch();
    await typeQuery('orienteering');
    expect(screen.queryByTestId('try-search-unavailable')).not.toBeInTheDocument();
    expect(screen.getByText(/No newsletters match/i)).toBeInTheDocument();
  });

  it('a degraded leg that still returned rows renders them', async () => {
    // Partial results are real results. This is what keeps the suggestion chips
    // — all of which have local catalog coverage — working through an upstream
    // wobble, instead of showing an error over perfectly good rows.
    state.data = [RESULT('techmeme')];
    state.liveStatus = 'degraded';
    renderTrySearch();
    await typeQuery('finance');
    expect(screen.getByTestId('try-search-results')).toBeInTheDocument();
    expect(screen.queryByTestId('try-search-unavailable')).not.toBeInTheDocument();
  });

  describe('in French', () => {
    beforeEach(() => {
      localStorage.setItem('nevarro:lang', 'fr');
    });

    it('shows FR chips instead of the English list', () => {
      renderTrySearch();
      expect(screen.getByRole('button', { name: 'climat' })).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: 'infolettres québécoises populaires' }),
      ).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'climate' })).not.toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'popular canadian newsletters' }),
      ).not.toBeInTheDocument();
    });

    it('a FR chip fills the input with its label but queries the English catalog term', async () => {
      state.data = [RESULT('heatmap')];
      renderTrySearch();
      fireEvent.click(screen.getByRole('button', { name: 'climat' }));
      await new Promise((r) => setTimeout(r, 300));
      expect(state.lastQuery).toBe('climate');
      expect(screen.getByLabelText('Rechercher des infolettres — démo en direct')).toHaveValue(
        'climat',
      );
      expect(screen.getByText('heatmap')).toBeInTheDocument();
    });

    it('maps the region chip to the English query the engine facets on', async () => {
      state.data = [RESULT('the-peak')];
      renderTrySearch();
      fireEvent.click(screen.getByRole('button', { name: 'infolettres québécoises populaires' }));
      await new Promise((r) => setTimeout(r, 300));
      expect(state.lastQuery).toBe('popular canadian newsletters');
    });

    it('free-typed text still passes through untranslated', async () => {
      state.data = [];
      renderTrySearch();
      fireEvent.change(screen.getByLabelText('Rechercher des infolettres — démo en direct'), {
        target: { value: 'jardinage' },
      });
      await new Promise((r) => setTimeout(r, 300));
      expect(state.lastQuery).toBe('jardinage');
    });
  });
});
