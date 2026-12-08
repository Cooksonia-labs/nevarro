import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { CatalogSubscription, SubscriptionsListResponse } from '@nevarro/api-client';

// Mutable hook state so each test can shape what the page sees.
const { state } = vi.hoisted(() => ({
  state: {
    subs: {
      data: undefined as SubscriptionsListResponse | undefined,
      isLoading: false,
      isSuccess: true,
      error: null as unknown,
    },
    catalog: { data: undefined as CatalogSubscription[] | undefined },
  },
}));

vi.mock('@nevarro/hooks', () => ({
  useAuth: () => ({
    user: { id: 'u1', email: 'demo@nevarroapp.com' },
    logout: vi.fn(),
  }),
  useSubscriptions: () => ({
    data: state.subs.data,
    isLoading: state.subs.isLoading,
    isSuccess: state.subs.isSuccess,
    error: state.subs.error,
    refetch: vi.fn(),
  }),
  useSubscriptionSummary: () => ({ data: undefined }),
  useCancelCandidates: () => ({ data: undefined }),
  useSavings: () => ({ data: undefined }),
  useCatalogSubscriptions: () => ({ data: state.catalog.data }),
  useNewsletterSubscription: () => ({
    unsubscribe: { mutate: vi.fn(), isPending: false },
  }),
  // Used by the always-mounted UnsubscribeDialog (open=false → early return).
  useAlternatives: () => ({ data: undefined, isLoading: false }),
  useRecordAlternativeOutcome: () => ({ mutate: vi.fn() }),
  useSwapAlternative: () => ({ mutate: vi.fn() }),
  useUnsubscribeSubscription: () => ({
    data: undefined,
    reset: vi.fn(),
    mutate: vi.fn(),
    isPending: false,
  }),
  // The dialog this page mounts reaches for the tier-3 consent mutation. The
  // opt-in behaviour itself is covered in `UnsubscribeDialog.test.tsx`; this
  // only has to exist, since a `vi.mock` factory replaces the whole module and
  // a missing export throws rather than falling through to the real one.
  useFinishUnsubscribeWithBrowser: () => ({
    mutate: vi.fn(),
    isPending: false,
    isSuccess: false,
    isError: false,
  }),
}));

import { SubscriptionsPage } from '../src/pages/Subscriptions';

const EMPTY_SUBS: SubscriptionsListResponse = {
  subscriptions: [],
  totalMonthlyCostCents: 0,
  paidCount: 0,
  freeCount: 0,
  categories: [],
  monthlySpendHistory: [],
};

const CATALOG_SUB = (name: string, domain: string): CatalogSubscription => ({
  id: domain,
  name,
  domain,
  category: 'finance',
  signupUrl: `https://${domain}/`,
});

function renderPage() {
  return render(
    <MemoryRouter>
      <SubscriptionsPage />
    </MemoryRouter>,
  );
}

describe('SubscriptionsPage — Following section visibility', () => {
  beforeEach(() => {
    window.matchMedia = vi.fn().mockReturnValue({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      media: '(prefers-color-scheme: dark)',
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    });
    state.subs = { data: undefined, isLoading: false, isSuccess: true, error: null };
    state.catalog = { data: undefined };
  });

  it('shows newsletters followed via discovery even with zero active subscriptions', () => {
    // The exact case from the bug report: a fresh user who has only just
    // subscribed via "Add new" and has received no issues yet. allSubs is
    // empty, but their follow must still be visible to read/manage.
    state.subs.data = EMPTY_SUBS;
    state.catalog.data = [CATALOG_SUB('The Diff', 'thediff.co')];

    renderPage();

    expect(screen.getByTestId('following-section')).toBeInTheDocument();
    expect(screen.getByText('The Diff')).toBeInTheDocument();
    // The billing-empty placeholder still renders alongside it.
    expect(screen.getByTestId('subscriptions-empty')).toBeInTheDocument();
  });

  it('still renders the billing-empty placeholder when there are no follows either', () => {
    state.subs.data = EMPTY_SUBS;
    state.catalog.data = [];

    renderPage();

    expect(screen.getByTestId('subscriptions-empty')).toBeInTheDocument();
    expect(screen.queryByTestId('following-section')).not.toBeInTheDocument();
  });
});
