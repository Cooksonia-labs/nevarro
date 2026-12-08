import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const { updateAvatarMutate, removeAvatarMutate, planState } = vi.hoisted(() => ({
  updateAvatarMutate: vi.fn(),
  removeAvatarMutate: vi.fn(),
  // Mutable so a test can flip the tier; PlanBadge reads this.
  planState: { current: { plan: 'FREE', isPro: false, isFree: true } },
}));
vi.mock('@nevarro/hooks', () => ({
  useUpdateAvatar: () => ({ mutate: updateAvatarMutate, isPending: false }),
  useRemoveAvatar: () => ({ mutate: removeAvatarMutate, isPending: false }),
  usePlan: () => planState.current,
}));

import { InboxHeader } from '../src/components/inbox/InboxHeader';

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
  updateAvatarMutate.mockClear();
  planState.current = { plan: 'FREE', isPro: false, isFree: true };
  // ThemeToggle (rendered in the open account menu) reads prefers-color-scheme.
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

function renderHeader(avatarUrl: string | null = null) {
  const onLogout = vi.fn();
  const onShowHelp = vi.fn();
  render(
    <MemoryRouter>
      <InboxHeader
        email="demo@nevarroapp.com"
        avatarUrl={avatarUrl}
        onLogout={onLogout}
        onShowHelp={onShowHelp}
      />
    </MemoryRouter>,
  );
  return { onLogout, onShowHelp };
}

describe('InboxHeader', () => {
  it('shows the brand mark, links it home, and keeps an accessible Inbox heading', () => {
    renderHeader();
    // The heading stays named "Inbox" (sr-only) so the page landmark is intact…
    expect(screen.getByRole('heading', { name: 'Inbox' })).toBeInTheDocument();
    // …while the petal mark renders in its place visually…
    const logo = screen.getByTestId('inbox-logo');
    expect(logo).toBeInTheDocument();
    // …and clicking it returns to the homepage (/home since the #229 cutover).
    expect(logo.closest('a')).toHaveAttribute('href', '/home');
  });

  it('falls back to tinted initials when no avatar is set', () => {
    renderHeader(null);
    expect(screen.queryByTestId('account-avatar-image')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Account menu' })).toHaveTextContent('DE');
  });

  it('renders the profile picture in the account chip when set', () => {
    const dataUrl = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
    renderHeader(dataUrl);
    const img = screen.getByTestId('account-avatar-image');
    expect(img).toHaveAttribute('src', dataUrl);
  });

  it('account menu lists the account actions, deep-links, and logs out', () => {
    const { onLogout, onShowHelp } = renderHeader();
    fireEvent.click(screen.getByRole('button', { name: 'Account menu' }));

    for (const label of [
      'Profile',
      'Reading stats',
      'Subscriptions',
      'Billing & spend',
      'Settings',
      'Keyboard shortcuts',
      'Help & feedback',
      'Log out',
    ]) {
      expect(screen.getByRole('menuitem', { name: label })).toBeInTheDocument();
    }

    // Profile + Billing deep-link straight to their settings sections.
    expect(screen.getByRole('menuitem', { name: 'Profile' })).toHaveAttribute(
      'href',
      '/settings#profile',
    );
    expect(screen.getByRole('menuitem', { name: 'Billing & spend' })).toHaveAttribute(
      'href',
      '/settings#billing',
    );
    expect(screen.getByRole('menuitem', { name: 'Help & feedback' }).getAttribute('href')).toMatch(
      /^mailto:hello@nevarroapp\.com/,
    );

    // Keyboard shortcuts opens the help dialog; Log out logs out.
    fireEvent.click(screen.getByRole('menuitem', { name: 'Keyboard shortcuts' }));
    expect(onShowHelp).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Account menu' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Log out' }));
    expect(onLogout).toHaveBeenCalled();
  });

  it('opens the picture picker from the account menu when none is set', () => {
    renderHeader(null);
    fireEvent.click(screen.getByRole('button', { name: 'Account menu' }));
    expect(screen.getByTestId('account-change-photo')).toHaveTextContent('Add a picture');
    // Opening it surfaces the Nevarro-originals dialog.
    fireEvent.click(screen.getByTestId('account-change-photo'));
    expect(screen.getByRole('dialog', { name: 'Choose your picture' })).toBeInTheDocument();
  });

  it('offers "Change picture" when an avatar is already set', () => {
    renderHeader('data:image/jpeg;base64,/9j/4AAQSkZJRg==');
    fireEvent.click(screen.getByRole('button', { name: 'Account menu' }));
    expect(screen.getByTestId('account-change-photo')).toHaveTextContent('Change picture');
  });

  // The tier label, the way Claude shows a plan in its account area: under the
  // email, quiet for Free and an accent pill for Pro.
  describe('plan tier', () => {
    it('shows Free and an upgrade row for a free account', () => {
      renderHeader();
      fireEvent.click(screen.getByRole('button', { name: 'Account menu' }));
      expect(screen.getByText('Free')).toBeInTheDocument();
      expect(screen.getByRole('menuitem', { name: 'Upgrade to Pro' })).toHaveAttribute(
        'href',
        '/settings#billing',
      );
    });

    it('shows the Pro badge and drops the upgrade row once subscribed', () => {
      planState.current = { plan: 'PAID', isPro: true, isFree: false };
      renderHeader();
      fireEvent.click(screen.getByRole('button', { name: 'Account menu' }));
      // Scoped to the menu: the header itself now carries a second "Pro" chip.
      expect(within(screen.getByRole('menu')).getByText('Pro')).toBeInTheDocument();
      expect(screen.queryByRole('menuitem', { name: 'Upgrade to Pro' })).toBeNull();
    });

    // The badge is deliberately NOT inside this row: its accessible name is
    // pinned by the assertions above, and a chip in it would silently become
    // "Billing & spend Pro".
    it('leaves the Billing & spend row untouched in both states', () => {
      planState.current = { plan: 'PAID', isPro: true, isFree: false };
      renderHeader();
      fireEvent.click(screen.getByRole('button', { name: 'Account menu' }));
      expect(screen.getByRole('menuitem', { name: 'Billing & spend' })).toBeInTheDocument();
    });
  });

  // The chip beside the mark — the always-visible tier, no click required.
  describe('plan chip beside the mark', () => {
    it('renders nothing beside the mark for a free account', () => {
      renderHeader();
      const banner = within(screen.getByRole('banner'));
      expect(banner.queryByText('Pro')).toBeNull();
      // Free is deliberately silent here, unlike in the account menu.
      expect(banner.queryByText('Free')).toBeNull();
    });

    it('shows a Pro chip beside the mark without renaming the heading', () => {
      planState.current = { plan: 'PAID', isPro: true, isFree: false };
      renderHeader();
      expect(within(screen.getByRole('banner')).getByText('Pro')).toBeInTheDocument();
      // Load-bearing: the chip is a sibling of the <h1>, so the heading is
      // still named exactly "Inbox" rather than "Inbox Pro".
      expect(screen.getByRole('heading', { name: 'Inbox' })).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Inbox' })).not.toHaveTextContent('Pro');
    });

    it('labels a legacy GROUP account Pro', () => {
      planState.current = { plan: 'GROUP', isPro: true, isFree: false };
      renderHeader();
      expect(within(screen.getByRole('banner')).getByText('Pro')).toBeInTheDocument();
    });
  });
});
