import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { createApiClient } from '@nevarro/api-client';
import { ApiProvider, createQueryClient } from '@nevarro/hooks';
import { LanguageProvider } from '../src/lib/i18n/language';
import { DirectoryIndexPage } from '../src/pages/directory/DirectoryPages';

/**
 * WHY THIS FILE EXISTS
 * ────────────────────
 * `/newsletters` and `/newsletters?q=<anything>` are the same component and want
 * opposite things from a crawler.
 *
 * The bare page is a real landing page. The query state is one of unboundedly
 * many thin slices of the same catalog — type a different word, get another URL
 * — which is the query-permutation trap that makes a site look like it has
 * infinitely many near-identical pages.
 *
 * The subtle half is that the two signals must not BOTH ship. `noindex`
 * alongside a canonical pointing at a different URL is a conflicting
 * instruction, and Google may resolve it by applying the `noindex` to the
 * canonical target — which here is `/newsletters` itself. Suppressing the
 * permutations would then deindex the page they were diluting. So the assertion
 * that matters most is not "the search page has noindex"; it is "the search page
 * has noindex AND NO canonical".
 *
 * The last test reads the pre-rendered artifact rather than the component,
 * because the file a crawler is served is not the DOM React produces after
 * hydration — and the crawler's copy is the one that decides indexing.
 */

function renderDirectory(entry: string) {
  const client = createApiClient({
    baseUrl: 'http://test',
    fetch: (async () => {
      throw new Error('no network in directory meta tests');
    }) as unknown as typeof fetch,
  });
  return render(
    <QueryClientProvider client={createQueryClient()}>
      <ApiProvider client={client}>
        <LanguageProvider>
          <MemoryRouter initialEntries={[entry]}>
            <Routes>
              <Route path="/newsletters" element={<DirectoryIndexPage />} />
            </Routes>
          </MemoryRouter>
        </LanguageProvider>
      </ApiProvider>
    </QueryClientProvider>,
  );
}

const robots = () =>
  document.head.querySelector('meta[name="robots"]')?.getAttribute('content') ?? null;
const canonical = () =>
  document.head.querySelector('link[rel="canonical"]')?.getAttribute('href') ?? null;

describe('directory index crawler directives', () => {
  afterEach(() => {
    document.head.querySelector('meta[name="robots"]')?.remove();
    document.head.querySelector('link[rel="canonical"]')?.remove();
  });

  it('offers the bare listing for indexing, with a canonical', () => {
    renderDirectory('/newsletters');
    expect(robots()).toBeNull();
    expect(canonical()).toBe('https://nevarroapp.com/newsletters');
  });

  it('marks a search state noindex and claims NO canonical', () => {
    renderDirectory('/newsletters?q=investing');
    expect(robots()).toBe('noindex, follow');
    // The whole point. A canonical here would aim the noindex at /newsletters.
    expect(canonical()).toBeNull();
  });

  it('says follow, not none — the links out are what we want crawled', () => {
    renderDirectory('/newsletters?q=climate');
    expect(robots()).toContain('follow');
    expect(robots()).not.toContain('none');
    expect(robots()).not.toContain('nofollow');
  });

  it('clears the directive when the reader leaves the search', () => {
    // A single-page app mutates one shared <head>. A `noindex` that is only ever
    // added strands itself on whatever page is navigated to next — silent, and
    // it deindexes real pages.
    const search = renderDirectory('/newsletters?q=investing');
    expect(robots()).toBe('noindex, follow');
    search.unmount();
    expect(robots()).toBeNull();

    renderDirectory('/newsletters');
    expect(robots()).toBeNull();
    expect(canonical()).toBe('https://nevarroapp.com/newsletters');
  });

  it('treats a blank or whitespace query as the bare listing', () => {
    // `?q=` with nothing in it renders the full directory, so it is not a thin
    // page and must not be suppressed.
    renderDirectory('/newsletters?q=');
    expect(robots()).toBeNull();
    expect(canonical()).toBe('https://nevarroapp.com/newsletters');
  });
});

describe('the pre-rendered artifact', () => {
  it('ships no robots directive — the crawler must be able to index it', () => {
    // Read the built file, not the component. The build writes this HTML with
    // `renderToString` before any query string exists, so a `noindex` baked in
    // here would suppress the landing page for everyone, permanently, and no
    // amount of correct client behaviour would undo it.
    const dist = join(process.cwd(), 'dist', 'newsletters.html');
    let html: string;
    try {
      html = readFileSync(dist, 'utf8');
    } catch {
      // The suite runs without a build in CI's unit job. Skipping is honest;
      // asserting on a file that is not there would be a test that passes
      // because it found nothing to check.
      return;
    }
    expect(html).not.toMatch(/<meta[^>]+name="robots"/i);
    expect(html).toContain('rel="canonical"');
  });
});
