import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { publications } from '@nevarro/catalog';
import type * as Hooks from '@nevarro/hooks';

const { authState } = vi.hoisted(() => ({
  authState: { value: null as { isAuthenticated: boolean } | null },
}));

vi.mock('@nevarro/hooks', async (importOriginal) => ({
  ...(await importOriginal<typeof Hooks>()),
  useOptionalAuth: () => authState.value,
}));

import { PublicationPage } from '../src/pages/directory/PublicationPage';

const publication = publications[0]!;

function renderPage() {
  return render(
    <MemoryRouter initialEntries={[`/newsletter/${publication.slug}`]}>
      <Routes>
        <Route path="/newsletter/:slug" element={<PublicationPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

/**
 * Discover now links into this page, so a signed-in reader can arrive from
 * inside the product — and be pitched the product they are already using.
 *
 * Safe under pre-render because `entry-prerender.tsx` mounts `AuthProvider` and
 * seeds the auth query with `null` ("settled, signed out"), the same seam
 * `Home.tsx` relies on. The emitted bytes therefore always carry the signup CTA;
 * only a hydrated session changes it.
 */
describe('PublicationPage CTA', () => {
  beforeEach(() => {
    authState.value = null;
  });

  it('pitches signup to a visitor', () => {
    authState.value = { isAuthenticated: false };
    renderPage();
    expect(screen.getByRole('link', { name: /Keep newsletters like this/i })).toHaveAttribute(
      'href',
      '/signup',
    );
    expect(screen.queryByRole('link', { name: 'Back to Nevarro' })).not.toBeInTheDocument();
  });

  /** No provider at all — a public route, and the pre-render path. */
  it('pitches signup when there is no auth context', () => {
    authState.value = null;
    renderPage();
    expect(screen.getByRole('link', { name: /Keep newsletters like this/i })).toBeInTheDocument();
  });

  it('offers the way back to a signed-in reader instead', () => {
    authState.value = { isAuthenticated: true };
    renderPage();
    expect(screen.getByRole('link', { name: 'Back to Nevarro' })).toHaveAttribute(
      'href',
      '/home?space=discover',
    );
    expect(
      screen.queryByRole('link', { name: /Keep newsletters like this/i }),
    ).not.toBeInTheDocument();
  });

  it('renders the publication either way', () => {
    for (const value of [null, { isAuthenticated: true }]) {
      authState.value = value;
      const { unmount } = renderPage();
      expect(screen.getByRole('heading', { level: 1, name: publication.name })).toBeInTheDocument();
      unmount();
    }
  });
});
