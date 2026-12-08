import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const { updateAvatarMutate, removeAvatarMutate, planState } = vi.hoisted(() => ({
  updateAvatarMutate: vi.fn(),
  removeAvatarMutate: vi.fn(),
  // Mutable so a test can flip the tier; ProChip and the account menu read it.
  planState: { current: { plan: 'FREE', isPro: false, isFree: true } },
}));
vi.mock('@nevarro/hooks', () => ({
  useUpdateAvatar: () => ({ mutate: updateAvatarMutate, isPending: false }),
  useRemoveAvatar: () => ({ mutate: removeAvatarMutate, isPending: false }),
  usePlan: () => planState.current,
}));

import { HomeRail } from '../src/components/home/HomeRail';

// The paywall assertions below describe life *after* the public beta. `BETA` is
// a module constant, so it's mocked off here; the beta-on behaviour is pinned
// separately in `tests/beta.test.tsx` against the real flag.
vi.mock('../src/lib/beta', () => ({
  BETA: false,
  BETA_BANNER_DISMISS_KEY: 'nevarro:beta-banner-seen',
}));

// The paid path is dormant behind `PAYWALL` (off in the open-source build), so
// this suite switches it on to keep that path covered.
vi.mock('../src/lib/paywall', () => ({
  PAYWALL: true,
  SOURCE_REPO_URL: 'https://github.com/Cooksonia-labs/nevarro',
}));

beforeEach(() => {
  planState.current = { plan: 'FREE', isPro: false, isFree: true };
  // RailThemeButton's initTheme reads prefers-color-scheme.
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
});

function renderRail() {
  render(
    <MemoryRouter>
      <HomeRail
        active="home"
        onSelect={vi.fn()}
        initials="RD"
        account={{ email: 'reader@nevarroapp.com', displayName: 'Reader', avatarUrl: null }}
        onLogout={vi.fn()}
        onOpenGuide={vi.fn()}
      />
    </MemoryRouter>,
  );
  return within(screen.getByRole('navigation', { name: 'Primary' }));
}

describe('HomeRail plan chip', () => {
  it('renders no tier chip for a free account', () => {
    const nav = renderRail();
    expect(nav.queryByText('Pro')).toBeNull();
    // Free is silent in the chrome — the pill's absence *is* the free state.
    expect(nav.queryByText('Free')).toBeNull();
  });

  it('stacks a Pro chip under the brand mark for a paid account', () => {
    planState.current = { plan: 'PAID', isPro: true, isFree: false };
    const nav = renderRail();
    expect(nav.getByText('Pro')).toBeInTheDocument();
    // Outside the button, so the mark's accessible name is untouched — this
    // query is the regression guard against nesting the chip inside it.
    const home = screen.getByRole('button', { name: 'Nevarro home' });
    expect(home).not.toHaveTextContent('Pro');
    // …and it's static text, not another rail control.
    expect(nav.queryByRole('button', { name: 'Pro' })).toBeNull();
  });

  it('labels a legacy GROUP account Pro', () => {
    planState.current = { plan: 'GROUP', isPro: true, isFree: false };
    expect(renderRail().getByText('Pro')).toBeInTheDocument();
  });
});
