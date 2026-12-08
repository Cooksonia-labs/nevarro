import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate } from 'react-router-dom';
import { ThemeToggle } from '../ThemeToggle';
import { AvatarPickerDialog } from '../avatar/AvatarPickerDialog';
import { PlanBadge, useShowUpgradeLink } from '../plan/PlanBadge';
import { SOURCE_REPO_URL } from '../../lib/paywall';

export interface HomeAccountMenuProps {
  email: string;
  displayName: string;
  /** Fallback for the rail chip + the menu-header avatar when no picture is set. */
  initials: string;
  avatarUrl: string | null;
  /** Clears the session; the menu redirects to /login afterwards. */
  onLogout: () => Promise<void> | void;
  /** Replays the first-run quick guide. Required so it can't go missing. */
  onOpenGuide: () => void;
}

/**
 * The account chip at the foot of the reading-Home rail, turned into a real
 * account menu — the affordance the old inbox header carried. The rail chip
 * stays initials-only; the opened menu is where your actual picture (and the
 * "Change picture" flow), the account links, theme, and Log out live.
 *
 * The panel is portaled into <body> (like the old InboxHeader menu) so its
 * z-index isn't trapped in the rail's stacking context and it stays clickable
 * above the canvas. It anchors to the right of the chip and bottom-aligns, so
 * it rises up out of the foot of the rail.
 */
export function HomeAccountMenu({
  email,
  displayName,
  initials,
  avatarUrl,
  onLogout,
  onOpenGuide,
}: HomeAccountMenuProps) {
  const [open, setOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const showUpgrade = useShowUpgradeLink();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; bottom: number }>({ left: 0, bottom: 0 });
  const navigate = useNavigate();

  const openPicker = () => {
    setOpen(false);
    setPickerOpen(true);
  };

  const handleLogout = async () => {
    setOpen(false);
    await onLogout();
    navigate('/login', { replace: true });
  };

  useEffect(() => {
    if (!open) return undefined;
    const place = () => {
      const r = buttonRef.current?.getBoundingClientRect();
      if (r) setPos({ left: r.right + 10, bottom: Math.max(10, window.innerHeight - r.bottom) });
    };
    place();
    function onDocClick(e: MouseEvent) {
      const target = e.target as Node;
      if (buttonRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false);
    }
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open]);

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Account menu"
        onClick={() => setOpen((v) => !v)}
        className={[
          'mt-1 grid h-[30px] w-[30px] place-items-center overflow-hidden rounded-full transition-colors',
          avatarUrl
            ? 'ring-1 ring-[color:var(--n-300)] hover:ring-[color:var(--accent)]'
            : 'bg-[color:var(--accent)]/[0.16] text-[11px] font-bold text-[color:var(--accent)] hover:bg-[color:var(--accent)]/[0.28]',
        ].join(' ')}
      >
        {avatarUrl ? (
          <img
            src={avatarUrl}
            alt=""
            aria-hidden
            data-testid="account-chip-image"
            className="h-full w-full rounded-full object-cover"
          />
        ) : (
          initials
        )}
      </button>

      {open
        ? createPortal(
            <div
              ref={panelRef}
              role="menu"
              style={{ position: 'fixed', left: pos.left, bottom: pos.bottom }}
              className="material-strong z-50 w-64 overflow-hidden rounded-2xl border border-[color:var(--material-border)] shadow-lg"
            >
              <div className="border-b border-[color:var(--n-200)] px-4 py-3">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={openPicker}
                    aria-label={avatarUrl ? 'Change profile photo' : 'Add profile photo'}
                    title={avatarUrl ? 'Change profile photo' : 'Add profile photo'}
                    className="group/avatar relative shrink-0 rounded-full focus-visible:outline-none"
                  >
                    {avatarUrl ? (
                      <img
                        src={avatarUrl}
                        alt=""
                        aria-hidden
                        data-testid="account-avatar-image"
                        className="h-11 w-11 rounded-full object-cover"
                      />
                    ) : (
                      <span
                        aria-hidden
                        className="flex h-11 w-11 items-center justify-center rounded-full bg-[color:var(--accent)]/[0.16] text-sm font-semibold text-[color:var(--accent)]"
                      >
                        {initials}
                      </span>
                    )}
                    <span className="absolute inset-0 flex items-center justify-center rounded-full bg-black/45 text-[10px] font-medium text-white opacity-0 transition-opacity group-hover/avatar:opacity-100">
                      Edit
                    </span>
                  </button>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-[color:var(--n-900)]">
                      {displayName}
                    </p>
                    <p className="truncate text-xs text-[color:var(--text-muted)]">{email}</p>
                    {/* Tier sits under the email — where an account menu is
                        already the place people look for account state. */}
                    <PlanBadge className="mt-1" />
                  </div>
                </div>
                <button
                  type="button"
                  onClick={openPicker}
                  data-testid="account-change-photo"
                  className="mt-2 text-xs font-medium text-[color:var(--accent)] hover:underline"
                >
                  {avatarUrl ? 'Change picture' : 'Add a picture'}
                </button>
              </div>
              <div className="p-1">
                <MenuLink to="/home?space=settings#profile" onClick={() => setOpen(false)}>
                  Profile
                </MenuLink>
                <MenuLink to="/stats" onClick={() => setOpen(false)}>
                  Reading stats
                </MenuLink>
                <MenuLink to="/subscriptions" onClick={() => setOpen(false)}>
                  Subscriptions
                </MenuLink>
                <MenuLink to="/home?space=settings#billing" onClick={() => setOpen(false)}>
                  Billing &amp; spend
                </MenuLink>
                {/* Only for Free accounts — the always-present way into the
                    funnel from inside the app. Kept as its own row rather than
                    a chip on "Billing & spend" above, whose accessible name is
                    pinned by tests. */}
                {showUpgrade ? (
                  <MenuLink to="/home?space=settings#billing" onClick={() => setOpen(false)}>
                    Upgrade to Pro
                  </MenuLink>
                ) : null}
              </div>
              <div className="border-t border-[color:var(--n-200)] p-1">
                <MenuLink to="/home?space=settings" onClick={() => setOpen(false)}>
                  Settings
                </MenuLink>
                <MenuButton
                  onClick={() => {
                    setOpen(false);
                    onOpenGuide();
                  }}
                >
                  Quick guide
                </MenuButton>
                <MenuLink to="/home?space=settings#feedback" onClick={() => setOpen(false)}>
                  Help &amp; feedback
                </MenuLink>
                {/* AGPL-3.0 §13: a network service running this code offers its
                    users the source. `SOURCE_REPO_URL` is the one place to change
                    for a fork. */}
                <a
                  href={SOURCE_REPO_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  role="menuitem"
                  data-testid="account-source-code"
                  onClick={() => setOpen(false)}
                  className={MENU_ITEM_CLASS}
                >
                  Source code
                </a>
              </div>
              <div className="flex items-center justify-between gap-2 border-t border-[color:var(--n-200)] p-2">
                <ThemeToggle />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => void handleLogout()}
                  className="rounded-md px-3 py-2 text-sm font-medium text-[color:var(--n-700)] hover:bg-[color:var(--n-100)]"
                >
                  Log out
                </button>
              </div>
            </div>,
            document.body,
          )
        : null}

      <AvatarPickerDialog
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        avatarUrl={avatarUrl}
      />
    </>
  );
}

const MENU_ITEM_CLASS =
  'block w-full rounded-md px-3 py-2 text-left text-sm text-[color:var(--n-700)] hover:bg-[color:var(--n-100)]';

function MenuLink({
  to,
  onClick,
  children,
}: {
  to: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <Link to={to} role="menuitem" onClick={onClick} className={MENU_ITEM_CLASS}>
      {children}
    </Link>
  );
}

/** Same row as `MenuLink`, for entries that open something instead of navigating. */
function MenuButton({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" role="menuitem" onClick={onClick} className={MENU_ITEM_CLASS}>
      {children}
    </button>
  );
}
