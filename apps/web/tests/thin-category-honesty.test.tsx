import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { createApiClient } from '@nevarro/api-client';
import { ApiProvider, createQueryClient } from '@nevarro/hooks';
import { LanguageProvider } from '../src/lib/i18n/language';
import { CategoryPage } from '../src/pages/directory/DirectoryPages';
import {
  categoryIsIndexable,
  categoryPublications,
  directoryCategories,
} from '../src/lib/directory';
import { MIN_CATEGORY_MEMBERS } from '@nevarro/catalog';

/**
 * WHY THIS FILE EXISTS
 * ────────────────────
 * A category page must not dress up a short list as a rich section. Two
 * mechanisms already stop it, and both are tested elsewhere:
 *
 *   `MIN_CATEGORY_MEMBERS` keeps a category with fewer than four publications
 *   from getting a page at all (`catalog.test.ts`, which also asserts the thin
 *   case is genuinely exercised rather than vacuously absent).
 *
 *   `categoryIsIndexable` drops the canonical and adds `noindex` when every
 *   member of a category is itself `noindex` — a list of pages we asked
 *   crawlers to skip is not worth indexing either.
 *
 * What was NOT pinned is the remaining half: the page saying **how many there
 * are**. That sentence is the whole reason a four-member category is honest
 * rather than misleading, and nothing asserted it — so a refactor could drop
 * it, round it, or replace it with "a curated selection" and every other test
 * would stay green.
 *
 * The smallest listable category is found at runtime rather than named, so this
 * keeps testing the floor case as the catalog changes. At the time of writing
 * that is `gaming`, with exactly four members — the brief's example, exactly.
 */

function renderCategory(category: string) {
  const client = createApiClient({
    baseUrl: 'http://test',
    fetch: (async () => {
      throw new Error('no network in category tests');
    }) as unknown as typeof fetch,
  });
  return render(
    <QueryClientProvider client={createQueryClient()}>
      <ApiProvider client={client}>
        <LanguageProvider>
          <MemoryRouter initialEntries={[`/newsletters/${category}`]}>
            <Routes>
              <Route path="/newsletters/:category" element={<CategoryPage />} />
            </Routes>
          </MemoryRouter>
        </LanguageProvider>
      </ApiProvider>
    </QueryClientProvider>,
  );
}

/** The listable category with the fewest members — the thinnest page we publish. */
function smallestListableCategory(): string {
  return [...directoryCategories()].sort(
    (a, b) => categoryPublications(a).length - categoryPublications(b).length,
  )[0]!;
}

describe('a thin category page is honest about its size', () => {
  const smallest = smallestListableCategory();
  const count = categoryPublications(smallest).length;

  it('is actually testing a floor-sized category', () => {
    // Guard the guard. If the catalog grew such that the smallest listable
    // category were large, every assertion below would still pass while
    // checking nothing about thinness.
    expect(count).toBeGreaterThanOrEqual(MIN_CATEGORY_MEMBERS);
    expect(count, `smallest listable category "${smallest}" is no longer thin`).toBeLessThan(
      MIN_CATEGORY_MEMBERS * 3,
    );
  });

  it('states the real number of publications on the page', () => {
    renderCategory(smallest);
    // The exact count, visible to a reader — not a meta tag, not "a selection".
    const label = new RegExp(`\\b${count}\\b[^.]*newsletters? in the Nevarro directory`, 'i');
    expect(screen.getByText(label)).toBeTruthy();
  });

  it('never inflates the count beyond what it lists', () => {
    renderCategory(smallest);
    const body = document.body.textContent ?? '';
    // A count higher than the membership would be the specific dishonesty here:
    // claiming depth the listing cannot show.
    const stated = /(\d+)\s+[a-z -]*newsletters? in the Nevarro directory/i.exec(body);
    expect(stated, 'the page no longer states a count at all').not.toBeNull();
    expect(Number(stated![1])).toBe(count);
  });

  it('does not advertise a category whose every entry is noindex', () => {
    // Exercised against the real catalog: these categories exist today.
    const allNoindex = directoryCategories().filter((c) => !categoryIsIndexable(c));
    expect(
      allNoindex.length,
      'no all-noindex category left — this rule is no longer exercised',
    ).toBeGreaterThan(0);
    // The page still renders for a reader who lands on it; it just is not
    // offered to a crawler. Hiding it entirely would orphan the publications.
    renderCategory(allNoindex[0]!);
    expect(document.head.querySelector('link[rel="canonical"]')).toBeNull();
  });

  it('agrees with the catalog rather than with a hardcoded list', () => {
    // Every listable category clears the floor. This is the assertion that
    // turns MIN_CATEGORY_MEMBERS from a constant into a gate.
    for (const c of directoryCategories()) {
      expect(
        categoryPublications(c).length,
        `${c} is listed with fewer than ${MIN_CATEGORY_MEMBERS} members`,
      ).toBeGreaterThanOrEqual(MIN_CATEGORY_MEMBERS);
    }
  });
});
