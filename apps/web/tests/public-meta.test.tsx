import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createApiClient } from '@nevarro/api-client';
import { ApiProvider, AuthProvider } from '@nevarro/hooks';
import { PRERENDER_ROUTES, NOT_FOUND_ROUTE } from '../src/lib/public-meta';
import { DEFAULT_TITLE, DEFAULT_DESCRIPTION } from '../src/lib/page-meta';
import { PricingPage } from '../src/pages/marketing/Pricing';
import { PrivacyPage } from '../src/pages/marketing/Privacy';
import { TermsPage } from '../src/pages/marketing/Terms';
import { QuizPage } from '../src/pages/marketing/Quiz';
import { LandingPage } from '../src/pages/marketing/Landing';
import { LoginPage } from '../src/pages/Login';
import { SignupPage } from '../src/pages/Signup';
import { NotFoundPage } from '../src/pages/NotFound';

/**
 * WHY THIS FILE EXISTS
 * ────────────────────
 * There are now two writers of a public page's head, and they must not
 * disagree:
 *
 *   - `scripts/prerender.mjs` reads `PRERENDER_ROUTES[].meta.en` at build time
 *     and bakes it into the served HTML. This is what a crawler gets.
 *   - `usePageMeta(META, path)` runs in an effect after hydration. This is what
 *     a human's tab title becomes ~200ms later.
 *
 * `public-meta.ts` re-exports each page's own meta object precisely so there is
 * one string, but "re-exports the right object" is an assumption, not a fact —
 * point the table at a stale export, or at another page's, and both writers
 * keep working while disagreeing. The crawler indexes one title and the visitor
 * sees a different one, and nothing anywhere is red.
 *
 * The pre-renderer cannot catch this: it would compare the table to itself. So
 * render each page for real and read back what `usePageMeta` actually wrote.
 */

function renderPage(path: string, ui: React.ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = createApiClient({
    baseUrl: 'http://test',
    fetch: (async () => {
      throw new Error('no network in meta tests');
    }) as unknown as typeof fetch,
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ApiProvider client={client}>
        <AuthProvider>
          <MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter>
        </AuthProvider>
      </ApiProvider>
    </QueryClientProvider>,
  );
}

/**
 * Every pre-rendered route needs a component here, or the test is a no-op for
 * it — enforced by the first assertion below rather than left to reviewers.
 */
const PAGES: Record<string, React.ReactElement> = {
  '/': <LandingPage />,
  '/pricing': <PricingPage />,
  '/privacy': <PrivacyPage />,
  '/terms': <TermsPage />,
  '/quiz': <QuizPage />,
  '/login': <LoginPage />,
  '/signup': <SignupPage />,
  [NOT_FOUND_ROUTE.path]: <NotFoundPage />,
};

/** The 404 is checked alongside the routes: it has a head, it just claims no canonical. */
const ALL_TARGETS = [...PRERENDER_ROUTES, NOT_FOUND_ROUTE];

const canonicalHref = () =>
  document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.getAttribute('href') ??
  null;
const metaContent = (attr: string, key: string) =>
  document.head.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`)?.getAttribute('content') ??
  null;

describe('pre-rendered routes agree with what the page itself sets', () => {
  it('has a component for every pre-rendered route', () => {
    // Guard the guard. A route added to PRERENDER_ROUTES without a component
    // here would be pre-rendered with nothing checking its head.
    const uncovered = ALL_TARGETS.filter((r) => !(r.path in PAGES)).map((r) => r.path);
    expect(
      uncovered,
      'These routes are pre-rendered but have no entry in PAGES, so nothing ' +
        'verifies the baked-in head matches what the page sets at runtime.\n' +
        uncovered.map((p) => `  ${p}`).join('\n'),
    ).toEqual([]);
    expect(PRERENDER_ROUTES.length).toBeGreaterThan(0);
  });

  for (const route of ALL_TARGETS) {
    describe(route.path, () => {
      it('writes the same title and description the pre-renderer bakes in', () => {
        renderPage(route.path, PAGES[route.path]!);

        expect(document.title).toBe(route.meta.en.title);
        expect(metaContent('name', 'description')).toBe(route.meta.en.description);
        expect(metaContent('property', 'og:title')).toBe(route.meta.en.title);
        expect(metaContent('property', 'og:description')).toBe(route.meta.en.description);
      });

      it('claims the canonical the pre-renderer writes', () => {
        renderPage(route.path, PAGES[route.path]!);
        expect(canonicalHref()).toBe(route.canonical);
      });

      it('does not fall back to the index.html defaults', () => {
        // A page whose meta never resolved is pre-rendered as a duplicate of
        // every other page — the exact duplicate-content problem pre-rendering
        // is meant to fix. The pre-renderer fails the build on this too; here it
        // is caught without needing one.
        expect(route.meta.en.title).not.toBe(DEFAULT_TITLE);
        expect(route.meta.en.description).not.toBe(DEFAULT_DESCRIPTION);
      });
    });
  }

  it('claims an absolute canonical on the production origin', () => {
    // A relative canonical is ignored by some crawlers and a preview-host
    // canonical tells Google the preview is the real page.
    for (const route of PRERENDER_ROUTES) {
      expect(route.canonical).toBe(`https://nevarroapp.com${route.path}`);
    }
  });
});
