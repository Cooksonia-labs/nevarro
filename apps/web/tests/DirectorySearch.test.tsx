import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import type { LiveSearchStatus, NewsletterSearchResult } from '@nevarro/api-client';

const { state } = vi.hoisted(() => ({
  state: {
    results: undefined as NewsletterSearchResult[] | undefined,
    liveStatus: 'ok' as LiveSearchStatus,
    isLoading: false,
    isError: false,
  },
}));

vi.mock('@nevarro/hooks', () => ({
  usePublicNewsletterSearch: (query: string) => {
    return {
      data: state.results
        ? {
            query,
            count: state.results.length,
            results: state.results,
            liveStatus: state.liveStatus,
          }
        : undefined,
      isLoading: state.isLoading,
      isError: state.isError,
    };
  },
}));

import {
  DirectorySearchBox,
  DirectorySearchResults,
} from '../src/components/directory/DirectorySearch';
import { directoryPublications } from '../src/lib/directory';

/** A query nothing in the catalog matches — the empty-state cases need one. */
const NONSENSE = 'zzqqxxvvjjkk';

/** A real publication with a plain, unique name, picked by shape not hardcoded. */
const REAL = (() => {
  const all = directoryPublications();
  const names = all.map((p) => p.name);
  const found = all.find(
    (p) =>
      /^[A-Za-z][A-Za-z0-9 ]{4,}$/.test(p.name) && names.filter((n) => n === p.name).length === 1,
  );
  if (!found) throw new Error('no plainly-named publication in the catalog to test with');
  return found;
})();

function REMOTE(id: string, over: Partial<NewsletterSearchResult> = {}): NewsletterSearchResult {
  return {
    id,
    name: id,
    domain: `${id}.invalid`,
    signupUrl: `https://${id}.invalid/`,
    provider: 'substack',
    category: 'tech',
    description: 'A newsletter.',
    region: 'Global',
    subscribers: 12_000,
    hot: false,
    score: 1,
    subscribed: false,
    paid: false,
    plans: [],
    ...over,
  };
}

function LocationProbe() {
  const l = useLocation();
  return <div data-testid="location">{`${l.pathname}${l.search}`}</div>;
}

function renderAt(ui: React.ReactNode, path = '/newsletters') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route
          path="*"
          element={
            <>
              {ui}
              <LocationProbe />
            </>
          }
        />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  state.results = undefined;
  state.liveStatus = 'ok';
  state.isLoading = false;
  state.isError = false;
});

describe('DirectorySearchResults', () => {
  it('shows catalog results while the search service is still answering', () => {
    state.isLoading = true; // engine in flight, no data yet
    renderAt(<DirectorySearchResults query={REAL.name} />);

    // The local leg is synchronous and needs nothing from the network. This is
    // the failure mode the whole local-first design exists for, so it is the
    // first thing asserted.
    expect(screen.getByRole('link', { name: REAL.name })).toBeTruthy();
  });

  it('renders engine results we have no page for under their own heading', () => {
    state.results = [REMOTE('orbit')];
    renderAt(<DirectorySearchResults query={NONSENSE} />);

    const list = screen.getByTestId('directory-search-remote');
    expect(list.textContent).toContain('orbit');
    expect(screen.getByText(/not in the directory yet/i)).toBeTruthy();
    expect(screen.queryByTestId('directory-search-empty')).toBeNull();
  });

  it('routes a subscribe on one of those to signup, carrying the newsletter', () => {
    state.results = [REMOTE('orbit')];
    renderAt(<DirectorySearchResults query={NONSENSE} />);

    fireEvent.click(screen.getByTestId('directory-subscribe-orbit'));
    expect(screen.getByTestId('location').textContent).toBe('/signup?subscribe=orbit');
  });

  it('says the wider search is down rather than claiming nothing matches', () => {
    state.isError = true;
    renderAt(<DirectorySearchResults query={NONSENSE} />);

    const empty = screen.getByTestId('directory-search-empty');
    expect(empty.textContent).toMatch(/not responding/i);
    // The dishonest version of this branch: an engine that never answered is
    // not evidence that nothing exists.
    expect(empty.textContent).not.toMatch(/nothing matches that\./i);
  });

  it('says the same when the engine answered but its live leg did not', () => {
    state.results = [];
    state.liveStatus = 'unavailable';
    renderAt(<DirectorySearchResults query={NONSENSE} />);

    expect(screen.getByTestId('directory-search-empty').textContent).toMatch(/not responding/i);
  });

  it('does claim no match when the engine ran and found nothing', () => {
    state.results = [];
    state.liveStatus = 'ok';
    renderAt(<DirectorySearchResults query={NONSENSE} />);

    const empty = screen.getByTestId('directory-search-empty');
    expect(empty.textContent).toMatch(/nothing matches that/i);
    expect(empty.textContent).not.toMatch(/not responding/i);
  });
});

describe('DirectorySearchBox', () => {
  it('submits to the directory with the query encoded', () => {
    renderAt(<DirectorySearchBox query="" />);

    fireEvent.change(screen.getByTestId('directory-search-input'), {
      target: { value: 'climate & energy' },
    });
    fireEvent.submit(screen.getByRole('search'));

    expect(screen.getByTestId('location').textContent).toBe(
      '/newsletters?q=climate%20%26%20energy',
    );
  });

  it('submits from a category page too, landing on the directory', () => {
    renderAt(<DirectorySearchBox query="" />, '/newsletters/ai');

    fireEvent.change(screen.getByTestId('directory-search-input'), { target: { value: 'design' } });
    fireEvent.submit(screen.getByRole('search'));

    expect(screen.getByTestId('location').textContent).toBe('/newsletters?q=design');
  });

  it('takes the query back from the URL, so Back and pasted links reach the field', () => {
    renderAt(<DirectorySearchBox query="climate" />);
    expect(screen.getByTestId<HTMLInputElement>('directory-search-input').value).toBe('climate');
  });

  describe('when live', () => {
    beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
    afterEach(() => vi.useRealTimers());

    it('puts the typed query in the URL after the debounce, not before', () => {
      renderAt(<DirectorySearchBox query="" live />);

      fireEvent.change(screen.getByTestId('directory-search-input'), { target: { value: 'ai' } });
      expect(screen.getByTestId('location').textContent).toBe('/newsletters');

      act(() => vi.advanceTimersByTime(250));
      expect(screen.getByTestId('location').textContent).toBe('/newsletters?q=ai');
    });

    it('clears the query from the URL when the field is emptied', () => {
      // Started AT the searched URL on purpose: asserting "/newsletters" from a
      // render that already began there would pass without the effect running.
      renderAt(<DirectorySearchBox query="ai" live />, '/newsletters?q=ai');
      expect(screen.getByTestId('location').textContent).toBe('/newsletters?q=ai');

      fireEvent.change(screen.getByTestId('directory-search-input'), { target: { value: '' } });
      act(() => vi.advanceTimersByTime(250));
      expect(screen.getByTestId('location').textContent).toBe('/newsletters');
    });
  });
});
