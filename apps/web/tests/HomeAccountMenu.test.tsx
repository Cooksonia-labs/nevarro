import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const { updateAvatarMutate, removeAvatarMutate, planState } = vi.hoisted(() => ({
  updateAvatarMutate: vi.fn(),
  removeAvatarMutate: vi.fn(),
  // Mutable so a test can flip the tier; PlanBadge reads this.
  planState: { current: { plan: 'FREE', isPro: false, isFree: true } },
}));
// AvatarPickerDialog and PlanBadge are what reach hooks from this menu.
vi.mock('@nevarro/hooks', () => ({
  useUpdateAvatar: () => ({ mutate: updateAvatarMutate, isPending: false }),
  useRemoveAvatar: () => ({ mutate: removeAvatarMutate, isPending: false }),
  usePlan: () => planState.current,
}));

import { HomeAccountMenu } from '../src/components/home/HomeAccountMenu';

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
  // ThemeToggle (rendered in the open menu) reads prefers-color-scheme.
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

function renderMenu(avatarUrl: string | null = null) {
  const onLogout = vi.fn();
  const onOpenGuide = vi.fn();
  render(
    <MemoryRouter>
      <HomeAccountMenu
        email="reader@nevarroapp.com"
        displayName="Reader"
        initials="RD"
        avatarUrl={avatarUrl}
        onLogout={onLogout}
        onOpenGuide={onOpenGuide}
      />
    </MemoryRouter>,
  );
  return { onLogout, onOpenGuide };
}

describe('HomeAccountMenu', () => {
  it('renders an initials chip trigger and keeps the menu closed until clicked', () => {
    renderMenu();
    const trigger = screen.getByRole('button', { name: 'Account menu' });
    expect(trigger).toHaveTextContent('RD');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('account-chip-image')).not.toBeInTheDocument();
    // Nothing from the menu is in the DOM yet.
    expect(screen.queryByRole('menuitem', { name: 'Settings' })).not.toBeInTheDocument();
  });

  it('shows the profile picture in the rail chip when one is set', () => {
    const dataUrl = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
    renderMenu(dataUrl);
    const trigger = screen.getByRole('button', { name: 'Account menu' });
    expect(screen.getByTestId('account-chip-image')).toHaveAttribute('src', dataUrl);
    // The initials fall away entirely once there's a real picture.
    expect(trigger).not.toHaveTextContent('RD');
  });

  it('lists the account actions, keeps settings in-Home, and logs out', () => {
    const { onLogout } = renderMenu();
    fireEvent.click(screen.getByRole('button', { name: 'Account menu' }));

    for (const label of [
      'Profile',
      'Reading stats',
      'Subscriptions',
      'Billing & spend',
      'Settings',
      'Help & feedback',
      'Log out',
    ]) {
      expect(screen.getByRole('menuitem', { name: label })).toBeInTheDocument();
    }

    // Settings links stay inside the reading Home (?space=settings), deep-linking
    // sections rather than bouncing to a differently-styled page.
    expect(screen.getByRole('menuitem', { name: 'Profile' })).toHaveAttribute(
      'href',
      '/home?space=settings#profile',
    );
    expect(screen.getByRole('menuitem', { name: 'Billing & spend' })).toHaveAttribute(
      'href',
      '/home?space=settings#billing',
    );
    expect(screen.getByRole('menuitem', { name: 'Settings' })).toHaveAttribute(
      'href',
      '/home?space=settings',
    );
    expect(screen.getByRole('menuitem', { name: 'Reading stats' })).toHaveAttribute(
      'href',
      '/stats',
    );
    expect(screen.getByRole('menuitem', { name: 'Subscriptions' })).toHaveAttribute(
      'href',
      '/subscriptions',
    );
    expect(screen.getByRole('menuitem', { name: 'Help & feedback' })).toHaveAttribute(
      'href',
      '/home?space=settings#feedback',
    );

    fireEvent.click(screen.getByRole('menuitem', { name: 'Log out' }));
    expect(onLogout).toHaveBeenCalled();
  });

  it('shows the name + email and offers to add a picture when none is set', () => {
    renderMenu(null);
    fireEvent.click(screen.getByRole('button', { name: 'Account menu' }));
    expect(screen.getByText('reader@nevarroapp.com')).toBeInTheDocument();
    expect(screen.queryByTestId('account-avatar-image')).not.toBeInTheDocument();
    expect(screen.getByTestId('account-change-photo')).toHaveTextContent('Add a picture');
    // Opening it surfaces the Nevarro-originals dialog.
    fireEvent.click(screen.getByTestId('account-change-photo'));
    expect(screen.getByRole('dialog', { name: 'Choose your picture' })).toBeInTheDocument();
  });

  it('shows the real picture in the menu and offers to change it when set', () => {
    const dataUrl = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
    renderMenu(dataUrl);
    fireEvent.click(screen.getByRole('button', { name: 'Account menu' }));
    expect(screen.getByTestId('account-avatar-image')).toHaveAttribute('src', dataUrl);
    expect(screen.getByTestId('account-change-photo')).toHaveTextContent('Change picture');
  });

  // The tier label, the way Claude shows a plan in its account area: under the
  // email, quiet for Free and an accent pill for Pro.
  describe('plan tier', () => {
    it('shows Free and an upgrade row for a free account', () => {
      renderMenu();
      fireEvent.click(screen.getByRole('button', { name: 'Account menu' }));
      expect(screen.getByText('Free')).toBeInTheDocument();
      expect(screen.getByRole('menuitem', { name: 'Upgrade to Pro' })).toHaveAttribute(
        'href',
        '/home?space=settings#billing',
      );
    });

    it('shows the Pro badge and drops the upgrade row once subscribed', () => {
      planState.current = { plan: 'PAID', isPro: true, isFree: false };
      renderMenu();
      fireEvent.click(screen.getByRole('button', { name: 'Account menu' }));
      expect(screen.getByText('Pro')).toBeInTheDocument();
      expect(screen.queryByRole('menuitem', { name: 'Upgrade to Pro' })).toBeNull();
    });

    // The badge is deliberately NOT inside this row: its accessible name is
    // pinned by the assertions above, and a chip in it would silently become
    // "Billing & spend Pro".
    it('leaves the Billing & spend row untouched in both states', () => {
      planState.current = { plan: 'PAID', isPro: true, isFree: false };
      renderMenu();
      fireEvent.click(screen.getByRole('button', { name: 'Account menu' }));
      expect(screen.getByRole('menuitem', { name: 'Billing & spend' })).toBeInTheDocument();
    });
  });
});
