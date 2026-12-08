import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { CatalogSubscription } from '@nevarro/api-client';

const { state } = vi.hoisted(() => ({
  state: { data: undefined as CatalogSubscription[] | undefined },
}));

vi.mock('@nevarro/hooks', () => ({
  useCatalogSubscriptions: () => ({ data: state.data }),
  useNewsletterSubscription: () => ({
    unsubscribe: { mutate: vi.fn(), isPending: false },
  }),
}));

import { FollowingSection } from '../src/pages/Subscriptions';

const SUB = (id: string, name: string, domain: string): CatalogSubscription => ({
  id,
  name,
  domain,
  category: 'tech',
  signupUrl: `https://${domain}/`,
});

describe('FollowingSection', () => {
  beforeEach(() => {
    state.data = undefined;
  });

  it('renders nothing when there are no catalog subscriptions', () => {
    const { container } = render(<FollowingSection activeDomains={[]} />);
    expect(container.firstChild).toBeNull();
  });

  it('lists followed newsletters not yet receiving', () => {
    state.data = [SUB('thediff.co', 'The Diff', 'thediff.co')];
    render(<FollowingSection activeDomains={[]} />);
    expect(screen.getByTestId('following-section')).toBeInTheDocument();
    expect(screen.getByText('The Diff')).toBeInTheDocument();
  });

  it('hides newsletters already active (receiving)', () => {
    state.data = [
      SUB('thediff.co', 'The Diff', 'thediff.co'),
      SUB('stratechery.com', 'Stratechery', 'stratechery.com'),
    ];
    // Stratechery is already in the active list → only The Diff shows.
    render(<FollowingSection activeDomains={['stratechery.com']} />);
    expect(screen.getByText('The Diff')).toBeInTheDocument();
    expect(screen.queryByText('Stratechery')).not.toBeInTheDocument();
  });

  it('renders nothing when every followed newsletter is already active', () => {
    state.data = [SUB('stratechery.com', 'Stratechery', 'stratechery.com')];
    const { container } = render(<FollowingSection activeDomains={['stratechery.com']} />);
    expect(container.firstChild).toBeNull();
  });
});
