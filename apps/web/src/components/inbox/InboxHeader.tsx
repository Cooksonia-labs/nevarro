import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { BrandMark } from '../delight/BrandMark';
import { ThemeToggle } from '../ThemeToggle';
import { avatarColors, senderInitials } from '../../lib/inbox/avatar';
import { AvatarPickerDialog } from '../avatar/AvatarPickerDialog';
import { PlanBadge, ProChip, useShowUpgradeLink } from '../plan/PlanBadge';
import { BetaChip } from '../BetaChip';

export interface InboxHeaderProps {
  email: string;
  displayName?: string | null;
  avatarUrl?: string | null;
  onLogout: () => void;
  onShowHelp: () => void;
}

/**
 * App header for the inbox — a quiet page title on the left and a single
 * account menu on the right. The account chip shows the user's profile
 * picture when one is set, falling back to tinted initials.
 */
export function InboxHeader({
  email,
  displayName,
  avatarUrl,
  onLogout,
  onShowHelp,
}: InboxHeaderProps) {
  const [open, setOpen] = useState(false);
  const showUpgrade = useShowUpgradeLink();
  const [pickerOpen, setPickerOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; right: number }>({ top: 0, right: 0 });

  const openPicker = () => {
    setOpen(false);
    setPickerOpen(true);
  };

  useEffect(() => {
    if (!open) return undefined;
    // Anchor the (portaled) panel to the trigger button. The panel renders into
    // <body> — not as a child of this sticky, backdrop-filtered header — so its
    // z-index isn't trapped in the header's stacking context and it stays
    // clickable above the issue-preview pane. See note on the panel below.
    const place = () => {
      const r = buttonRef.current?.getBoundingClientRect();
      if (r) setPos({ top: r.bottom + 8, right: Math.max(8, window.innerWidth - r.right) });
    };
    place();
    function onDocClick(e: MouseEvent) {
      const target = e.target as Node;
      if (menuRef.current?.contains(target) || panelRef.current?.contains(target)) return;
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

  const name = displayName?.trim() || email;
  const avatar = avatarColors(email);

  return (
    <>
      <header className="material sticky top-0 z-30 flex h-14 shrink-0 items-center justify-between border-b border-[color:var(--material-border)] px-4">
        {/* The chip is a sibling of the <h1>, never a child: the heading's
            accessible name is pinned to exactly "Inbox" by test, and a chip
            inside would silently make that "Inbox Pro". The wrapper also keeps
            the header at two flex children, so `justify-between` still means
            "title left, account right". */}
        <div className="flex items-center gap-2">
          <h1 className="flex items-center">
            <Link
              to="/home"
              className="flex items-center rounded transition-opacity hover:opacity-80 focus-visible:outline-none"
            >
              <BrandMark size={26} data-testid="inbox-logo" />
              <span className="sr-only">Inbox</span>
            </Link>
          </h1>
          <ProChip />
          <BetaChip />
        </div>

        <div ref={menuRef} className="relative">
          <button
            ref={buttonRef}
            type="button"
            aria-haspopup="menu"
            aria-expanded={open}
            aria-label="Account menu"
            onClick={() => setOpen((v) => !v)}
            className="flex items-center gap-2 rounded-full p-0.5 pr-2 text-sm hover:bg-[color:var(--n-100)] focus-visible:outline-none"
          >
            {avatarUrl ? (
              <img
                src={avatarUrl}
                alt=""
                aria-hidden
                data-testid="account-avatar-image"
                className="h-8 w-8 rounded-full object-cover"
              />
            ) : (
              <span
                aria-hidden
                className="flex h-8 w-8 items-center justify-center rounded-full text-xs font-semibold"
                style={{ backgroundColor: avatar.bg, color: avatar.fg }}
              >
                {senderInitials(name)}
              </span>
            )}
            <span className="hidden max-w-[12rem] truncate text-[color:var(--n-700)] sm:inline">
              {name}
            </span>
          </button>

          {open
            ? createPortal(
                <div
                  ref={panelRef}
                  role="menu"
                  style={{ position: 'fixed', top: pos.top, right: pos.right }}
                  className="material-strong z-50 w-60 overflow-hidden rounded-xl border border-[color:var(--material-border)] shadow-lg"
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
                            className="h-11 w-11 rounded-full object-cover"
                          />
                        ) : (
                          <span
                            aria-hidden
                            className="flex h-11 w-11 items-center justify-center rounded-full text-sm font-semibold"
                            style={{ backgroundColor: avatar.bg, color: avatar.fg }}
                          >
                            {senderInitials(name)}
                          </span>
                        )}
                        <span className="absolute inset-0 flex items-center justify-center rounded-full bg-black/45 text-[10px] font-medium text-white opacity-0 transition-opacity group-hover/avatar:opacity-100">
                          Edit
                        </span>
                      </button>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-[color:var(--n-900)]">
                          {name}
                        </p>
                        <p className="truncate text-xs text-[color:var(--text-muted)]">{email}</p>
                        {/* Tier under the email, mirroring the Home rail menu. */}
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
                    <MenuLink to="/settings#profile" onClick={() => setOpen(false)}>
                      Profile
                    </MenuLink>
                    <MenuLink to="/stats" onClick={() => setOpen(false)}>
                      Reading stats
                    </MenuLink>
                    <MenuLink to="/subscriptions" onClick={() => setOpen(false)}>
                      Subscriptions
                    </MenuLink>
                    <MenuLink to="/settings#billing" onClick={() => setOpen(false)}>
                      Billing &amp; spend
                    </MenuLink>
                    {/* Free accounts only. Separate row so the accessible name
                        of "Billing & spend" above stays exactly as pinned. */}
                    {showUpgrade ? (
                      <MenuLink to="/settings#billing" onClick={() => setOpen(false)}>
                        Upgrade to Pro
                      </MenuLink>
                    ) : null}
                  </div>
                  <div className="border-t border-[color:var(--n-200)] p-1">
                    <MenuLink to="/settings" onClick={() => setOpen(false)}>
                      Settings
                    </MenuLink>
                    <MenuButton
                      onClick={() => {
                        setOpen(false);
                        onShowHelp();
                      }}
                    >
                      Keyboard shortcuts
                    </MenuButton>
                    <MenuExternal
                      href="mailto:hello@nevarroapp.com?subject=Nevarro%20feedback"
                      onClick={() => setOpen(false)}
                    >
                      Help &amp; feedback
                    </MenuExternal>
                  </div>
                  <div className="flex items-center justify-between gap-2 border-t border-[color:var(--n-200)] p-2">
                    <ThemeToggle />
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setOpen(false);
                        onLogout();
                      }}
                      className="rounded-md px-3 py-2 text-sm font-medium text-[color:var(--n-700)] hover:bg-[color:var(--n-100)]"
                    >
                      Log out
                    </button>
                  </div>
                </div>,
                document.body,
              )
            : null}
        </div>
      </header>
      <AvatarPickerDialog
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        avatarUrl={avatarUrl}
      />
    </>
  );
}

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
    <Link
      to={to}
      role="menuitem"
      onClick={onClick}
      className="block rounded-md px-3 py-2 text-sm text-[color:var(--n-700)] hover:bg-[color:var(--n-100)]"
    >
      {children}
    </Link>
  );
}

function MenuButton({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className="block w-full rounded-md px-3 py-2 text-left text-sm text-[color:var(--n-700)] hover:bg-[color:var(--n-100)]"
    >
      {children}
    </button>
  );
}

function MenuExternal({
  href,
  onClick,
  children,
}: {
  href: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <a
      href={href}
      role="menuitem"
      onClick={onClick}
      className="block rounded-md px-3 py-2 text-sm text-[color:var(--n-700)] hover:bg-[color:var(--n-100)]"
    >
      {children}
    </a>
  );
}
