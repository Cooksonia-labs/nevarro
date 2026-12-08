import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { createApiClient } from '@nevarro/api-client';
import { ApiProvider, AuthProvider, createQueryClient } from '@nevarro/hooks';
import { LanguageProvider, useLanguage } from '../src/lib/i18n/language';
import { DEFAULT_DESCRIPTION, DEFAULT_TITLE, useDocumentTitle } from '../src/lib/page-meta';
import { PricingPage } from '../src/pages/marketing/Pricing';
import { NotFoundPage } from '../src/pages/NotFound';

function metaContent(selector: string): string | null {
  return document.head.querySelector(selector)?.getAttribute('content') ?? null;
}

function canonicalHref(): string | null {
  return document.head.querySelector('link[rel="canonical"]')?.getAttribute('href') ?? null;
}

function LangSwitch() {
  const { setLang } = useLanguage();
  return (
    <button type="button" onClick={() => setLang('fr')}>
      switch-to-fr
    </button>
  );
}

// The pricing page's plan cards can start a checkout, so they need an
// ApiClient — both providers wrap RouterProvider in `main.tsx`. No
// AuthProvider: `useOptionalAuth` treats its absence as signed out, which is
// the state these meta assertions want.
function renderPricing() {
  const client = createApiClient({
    baseUrl: 'http://test',
    fetch: (async () => {
      throw new Error('no network in page-meta tests');
    }) as unknown as typeof fetch,
  });
  return render(
    <QueryClientProvider client={createQueryClient()}>
      <ApiProvider client={client}>
        <LanguageProvider>
          <MemoryRouter initialEntries={['/pricing']}>
            <LangSwitch />
            <PricingPage />
          </MemoryRouter>
        </LanguageProvider>
      </ApiProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  window.localStorage.clear();
});

describe('usePageMeta', () => {
  it('sets the per-page title, meta description, og tags, and canonical link', () => {
    renderPricing();
    expect(document.title).toBe('Pricing — Nevarro');
    expect(metaContent('meta[name="description"]')).toMatch(/compare nevarro plans/i);
    expect(metaContent('meta[property="og:title"]')).toBe('Pricing — Nevarro');
    expect(metaContent('meta[property="og:description"]')).toMatch(/compare nevarro plans/i);
    expect(canonicalHref()).toBe('https://nevarroapp.com/pricing');
  });

  it('does not offer an upgrade this product cannot sell', () => {
    // This used to assert /free for one inbox/, pinning a description that read
    // "Nevarro is free for one inbox. Upgrade to Pro for …" — a claim the page's
    // own body refuses to make, because `PlanCards` drops the Pro CTA when no
    // payment provider is wired up and the beta notice says everything here is
    // free today. It survived only because nothing rendered the meta anywhere a
    // human would read it. Pre-rendering makes it the search-result snippet, so
    // assert the absence directly rather than trusting the replacement string.
    renderPricing();
    const description = metaContent('meta[name="description"]');

    // Guard the guard: a null description would satisfy every `not.toMatch`
    // below while meaning the meta never rendered at all.
    expect(description, 'no description rendered — the assertions below are vacuous').toBeTruthy();
    expect(description).not.toMatch(/upgrade to pro/i);
    expect(description).not.toMatch(/free for one inbox/i);
    expect(description).not.toMatch(/\d+-day free trial/i);
  });

  it('updates the title and description when the language switches to French', () => {
    renderPricing();
    fireEvent.click(screen.getByRole('button', { name: 'switch-to-fr' }));
    expect(document.title).toBe('Tarifs — Nevarro');
    expect(metaContent('meta[name="description"]')).toMatch(/gratuit pour une boîte/i);
    expect(canonicalHref()).toBe('https://nevarroapp.com/pricing');
  });

  it('restores the default head on unmount so authed routes keep the static tags', () => {
    const { unmount } = renderPricing();
    unmount();
    // Asserted against the exported constants, not literals. What this test owns
    // is the RESTORE — that unmounting puts the static head back — and it still
    // fails if the pricing head is left behind. Hardcoding the strings here only
    // added a fourth copy of a value that already has to stay in lockstep across
    // page-meta.ts, index.html and scripts/assert-prerendered.mjs; the VALUE is
    // pinned by public-meta.test.tsx and the pre-render gate, which is where it
    // belongs.
    expect(document.title).toBe(DEFAULT_TITLE);
    expect(metaContent('meta[name="description"]')).toBe(DEFAULT_DESCRIPTION);
    expect(canonicalHref()).toBeNull();
  });

  it('gives the 404 page a title but no canonical link', () => {
    // NotFoundPage reads auth state for its CTA, so it needs the full provider stack.
    const fetchMock = vi.fn(async () => new Response(null, { status: 401 }));
    const client = createApiClient({ baseUrl: 'http://test', fetch: fetchMock as typeof fetch });
    render(
      <QueryClientProvider client={createQueryClient()}>
        <ApiProvider client={client}>
          <AuthProvider>
            <MemoryRouter initialEntries={['/nope']}>
              <NotFoundPage />
            </MemoryRouter>
          </AuthProvider>
        </ApiProvider>
      </QueryClientProvider>,
    );
    expect(document.title).toBe('Page not found — Nevarro');
    expect(canonicalHref()).toBeNull();
  });
});

function TitleProbe({ title }: { title?: string | null }) {
  useDocumentTitle(title);
  return null;
}

describe('useDocumentTitle', () => {
  it('sets the contextual title, follows updates, and restores the default on unmount', () => {
    const { rerender, unmount } = render(<TitleProbe title="Stats" />);
    expect(document.title).toBe('Stats — Nevarro');

    rerender(<TitleProbe title="Advanced stats" />);
    expect(document.title).toBe('Advanced stats — Nevarro');

    unmount();
    expect(document.title).toBe('Nevarro');
  });

  it('leaves the title untouched while null, then applies once it resolves', () => {
    document.title = 'Nevarro';
    const { rerender } = render(<TitleProbe title={null} />);
    expect(document.title).toBe('Nevarro');

    rerender(<TitleProbe title="Why edges keep winning" />);
    expect(document.title).toBe('Why edges keep winning — Nevarro');
  });
});
