import { useEffect, useSyncExternalStore } from 'react';
import { HomeIcons } from '@nevarro/ui';
import { BrandMark } from '../delight/BrandMark';
import { ProChip } from '../plan/PlanBadge';
import { BetaChip } from '../BetaChip';
import {
  getThemePreference,
  initTheme,
  resolveTheme,
  setThemePreference,
  subscribeTheme,
  type ThemePreference,
} from '../../lib/theme';
import { HomeAccountMenu } from './HomeAccountMenu';
import { PRIMARY_SPACES, SETTINGS_SPACE, type SpaceDef, type SpaceId } from './spaces';

interface HomeRailProps {
  active: SpaceId;
  onSelect: (id: SpaceId) => void;
  /** Initials shown in the account chip (falls back to a dot). */
  initials: string;
  /** Identity + sign-out for the account menu on the rail foot. */
  account: { email: string; displayName: string; avatarUrl: string | null };
  onLogout: () => Promise<void> | void;
  /** Replays the first-run quick guide from the account menu. */
  onOpenGuide: () => void;
  /** Spaces that currently have a pending suggestion — renders a small dot. */
  spacesWithDot?: SpaceId[];
}

/**
 * The slim 68px rail. Icon-only with hover tooltips + aria-labels, an active
 * accent tint and left-edge bar, the brand mark on top and the account chip on
 * the foot. Settings is pinned below a flexible spacer.
 */
export function HomeRail({
  active,
  onSelect,
  initials,
  account,
  onLogout,
  onOpenGuide,
  spacesWithDot = [],
}: HomeRailProps) {
  return (
    <nav
      aria-label="Primary"
      className="flex w-[68px] shrink-0 flex-col items-center gap-1 border-r border-[color:var(--n-200)] bg-[color:var(--n-100)] py-4"
    >
      {/* The 68px rail has no room beside the mark, so the tier stacks under it.
          `mb-3` moves from the button onto this wrapper: a Free account renders
          no chip, so the wrapper collapses to exactly the button's box and the
          rail's spacing is unchanged from before the chip existed. */}
      <div className="mb-3 flex flex-col items-center gap-1">
        <button
          type="button"
          onClick={() => onSelect('home')}
          aria-label="Nevarro home"
          className="group relative grid h-[42px] w-[42px] place-items-center rounded-[13px] transition-colors hover:bg-[color:var(--n-200)]"
        >
          <BrandMark aria-hidden size={30} className="h-[30px] w-[30px]" />
          <span
            role="tooltip"
            className="pointer-events-none invisible absolute left-[52px] top-1/2 z-40 -translate-y-1/2 whitespace-nowrap rounded-lg bg-[color:var(--n-800)] px-2.5 py-1 text-xs font-semibold text-[color:var(--n-50)] opacity-0 shadow-lg transition-opacity group-hover:visible group-hover:opacity-100"
          >
            Nevarro home
          </span>
        </button>
        <ProChip />
        <BetaChip />
      </div>

      {PRIMARY_SPACES.map((space) => (
        <RailButton
          key={space.id}
          space={space}
          active={active === space.id}
          hasDot={spacesWithDot.includes(space.id)}
          onSelect={onSelect}
        />
      ))}

      <div className="flex-1" />

      <RailButton
        space={SETTINGS_SPACE}
        active={active === SETTINGS_SPACE.id}
        hasDot={spacesWithDot.includes(SETTINGS_SPACE.id)}
        onSelect={onSelect}
      />
      <RailThemeButton />
      <HomeAccountMenu
        email={account.email}
        displayName={account.displayName}
        initials={initials}
        avatarUrl={account.avatarUrl}
        onLogout={onLogout}
        onOpenGuide={onOpenGuide}
      />
    </nav>
  );
}

function RailButton({
  space,
  active,
  hasDot,
  onSelect,
}: {
  space: SpaceDef;
  active: boolean;
  hasDot: boolean;
  onSelect: (id: SpaceId) => void;
}) {
  const { Icon, label, id } = space;
  return (
    <button
      type="button"
      onClick={() => onSelect(id)}
      aria-label={label}
      aria-current={active ? 'page' : undefined}
      className={[
        'group relative grid h-[42px] w-[42px] place-items-center rounded-[13px] transition-colors',
        active
          ? 'bg-[color:var(--accent)]/[0.14] text-[color:var(--accent)]'
          : 'text-[color:var(--text-muted)] hover:bg-[color:var(--n-200)] hover:text-[color:var(--n-900)]',
      ].join(' ')}
    >
      {active ? (
        <span
          aria-hidden
          className="absolute -left-[13px] top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-r bg-[color:var(--accent)]"
        />
      ) : null}
      <Icon size={21} strokeWidth={1.7} />
      {hasDot ? (
        <span
          aria-hidden
          className="absolute right-2 top-2 h-1.5 w-1.5 rounded-full bg-[color:var(--danger)]"
        />
      ) : null}
      <span
        role="tooltip"
        className="pointer-events-none invisible absolute left-[52px] top-1/2 z-40 -translate-y-1/2 whitespace-nowrap rounded-lg bg-[color:var(--n-800)] px-2.5 py-1 text-xs font-semibold text-[color:var(--n-50)] opacity-0 shadow-lg transition-opacity group-hover:visible group-hover:opacity-100"
      >
        {label}
      </span>
    </button>
  );
}

/** Compact rail theme control — same store as the app's ThemeToggle, icon-only. */
function RailThemeButton() {
  const preference = useSyncExternalStore<ThemePreference>(
    subscribeTheme,
    getThemePreference,
    () => 'system',
  );
  useEffect(() => {
    initTheme();
  }, []);

  const cycle: ThemePreference[] = ['system', 'light', 'dark'];
  const next = cycle[(cycle.indexOf(preference) + 1) % cycle.length] ?? 'system';
  const isDark = resolveTheme(preference) === 'dark';
  const labels: Record<ThemePreference, string> = {
    system: 'System',
    light: 'Light',
    dark: 'Dark',
  };

  return (
    <button
      type="button"
      onClick={() => setThemePreference(next)}
      aria-label={`Theme: ${labels[preference]}. Switch to ${labels[next]}.`}
      className="group relative grid h-[42px] w-[42px] place-items-center rounded-[13px] text-[color:var(--text-muted)] transition-colors hover:bg-[color:var(--n-200)] hover:text-[color:var(--n-900)]"
    >
      {isDark ? (
        <HomeIcons.Sun size={20} strokeWidth={1.7} />
      ) : (
        <HomeIcons.Moon size={20} strokeWidth={1.7} />
      )}
      <span
        role="tooltip"
        className="pointer-events-none invisible absolute left-[52px] top-1/2 z-40 -translate-y-1/2 whitespace-nowrap rounded-lg bg-[color:var(--n-800)] px-2.5 py-1 text-xs font-semibold text-[color:var(--n-50)] opacity-0 shadow-lg transition-opacity group-hover:visible group-hover:opacity-100"
      >
        Theme: {labels[preference]}
      </span>
    </button>
  );
}
