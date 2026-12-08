import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Navigate, useLocation, useSearchParams } from 'react-router-dom';
import { HomeIcons } from '@nevarro/ui';
import { useAuth } from '@nevarro/hooks';
import { ONBOARDING_COMPLETE_STEP } from '@nevarro/api-client';
import { getThemePreference, resolveTheme, setThemePreference } from '../../lib/theme';
import { hasSeenHomeGuide, markHomeGuideSeen } from '../../lib/home/guide-seen';
import { markSpaceIntroSeen } from '../../lib/home/space-intro-seen';
import { BetaBanner } from '../BetaBanner';
import { FeedbackDialog } from '../FeedbackDialog';
import { HomeRail } from './HomeRail';
import { HomeSpace } from './HomeSpace';
import { MoneySpace } from './MoneySpace';
import { IntelligenceSpace } from '../intelligence/IntelligenceSpace';
import { DiscoverSpace } from './DiscoverSpace';
import { LibrarySpace } from './LibrarySpace';
import { StacksSpace } from './StacksSpace';
import { SettingsSpace } from './SettingsSpace';
import { AssistantSpace } from './AssistantSpace';
import { ReaderOverlay } from './ReaderOverlay';
import { CommandPalette, type Command } from './CommandPalette';
import { HomeGuide } from './HomeGuide';
import { SPACE_INTROS, SpaceIntro, shouldAutoOpenIntro } from './space-intros';
import { SpaceIntroProvider } from './space-intros/context';
import { MilestoneWatcher } from '../delight/MilestoneWatcher';
import { ALL_SPACES, spaceById, type SpaceId } from './spaces';

/**
 * A plausible first name from an email localpart, or null when there isn't one.
 *
 * Signup captures no name, so the greeting has only the address to work with.
 * Title-casing the raw localpart produced "Good afternoon, Admin+nv0901" — and
 * for ordinary addresses "Jane.doe" or "J.smith+news". Strip the `+tag`, take
 * the first separated segment, and accept it only if it reads like a name;
 * greeting someone by a mangled string is worse than not greeting them by name.
 */
export function greetingNameFor(user: { username: string | null; email: string }): string | null {
  if (user.username) return user.username;
  const local = (user.email.split('@')[0] ?? '').split('+')[0] ?? '';
  const first = local.split(/[._-]/).filter(Boolean)[0] ?? '';
  // Letters only, and long enough that "j" or "a1b2" doesn't become a name.
  if (first.length < 2 || !/^\p{L}+$/u.test(first)) return null;
  return first.charAt(0).toUpperCase() + first.slice(1).toLowerCase();
}

/** Name for the account chip, which always needs something to show. */
function displayNameFor(user: { username: string | null; email: string }): string {
  return greetingNameFor(user) ?? user.email.split('@')[0] ?? 'there';
}

function initialsFor(name: string): string {
  const words = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const chars = words.length >= 2 ? words[0]![0]! + words[1]![0]! : name.slice(0, 2);
  return chars.toUpperCase();
}

/**
 * The reading-Home frame: the slim rail plus a scrolling canvas that swaps
 * between spaces client-side (no route change, so switching is instant). The
 * canvas resets to the top on every space change, matching the prototype.
 */
function isSpaceId(value: string | null): value is SpaceId {
  return ALL_SPACES.some((s) => s.id === value);
}

export function HomeShell() {
  const { user, logout } = useAuth();
  // The active space lives in `?space=` so sub-pages (Subscriptions, Settings,
  // Recommendations) can link back into the space the user came from. `replace`
  // keeps rail/⌘K switches from stacking history entries.
  const [searchParams, setSearchParams] = useSearchParams();
  const { hash } = useLocation();
  const spaceParam = searchParams.get('space');
  const active: SpaceId = isSpaceId(spaceParam) ? spaceParam : 'home';
  const setActive = (id: SpaceId) =>
    setSearchParams(id === 'home' ? {} : { space: id }, { replace: true });
  const [readerId, setReaderId] = useState<string | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [introSpace, setIntroSpace] = useState<SpaceId | null>(null);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const canvasRef = useRef<HTMLElement>(null);
  const onboarded = (user?.onboardingStep ?? 0) >= ONBOARDING_COMPLETE_STEP;

  useEffect(() => {
    canvasRef.current?.scrollTo({ top: 0 });
  }, [active]);

  // The quick guide runs once per browser. Gated on `onboarded` so a user being
  // bounced back into first-run doesn't burn the flag on a Home they never saw.
  useEffect(() => {
    if (!onboarded || hasSeenHomeGuide()) return;
    markHomeGuideSeen();
    setGuideOpen(true);
  }, [onboarded]);

  // Each space explains itself the first time it's opened, the way Stacks
  // already did — the rail is icon-only, so otherwise a space is a glyph you
  // clicked and a surface you have to reverse-engineer. Marked seen on open,
  // not on finish: a reader who dismisses it half-way has made their choice.
  //
  // Skipped when the URL carries a hash. The account menu deep-links
  // `?space=settings#billing`, and a modal thrown over a deep-linked scroll
  // target is worse than no demo — the header's replay button still reaches it.
  useEffect(() => {
    if (!shouldAutoOpenIntro({ space: active, onboarded, hash })) return;
    markSpaceIntroSeen(active);
    setIntroSpace(active);
  }, [active, onboarded, hash]);

  // Replay for the space the reader is standing in. Home's demo is the quick
  // guide; Stacks keeps its own button, so neither routes through here.
  const openIntroForActive = useCallback(() => {
    if (active === 'home') {
      setGuideOpen(true);
      return;
    }
    if (SPACE_INTROS[active]) setIntroSpace(active);
  }, [active]);
  const introContext = useMemo(() => ({ openIntro: openIntroForActive }), [openIntroForActive]);

  // Rail clicks (including the brand mark) reset the scroll even when the
  // space doesn't change, so the logo always lands on the top of Home.
  function selectSpace(id: SpaceId) {
    setActive(id);
    canvasRef.current?.scrollTo({ top: 0 });
  }

  // Global ⌘K / Ctrl+K toggles the command palette.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Built each render, so the theme command reflects the current theme when opened.
  const isDark = resolveTheme(getThemePreference()) === 'dark';
  const commands: Command[] = [
    ...ALL_SPACES.map((s) => ({
      id: `space-${s.id}`,
      label: s.label,
      hint: 'Space',
      Icon: s.Icon,
      keywords: s.blurb,
      run: () => setActive(s.id),
    })),
    {
      id: 'toggle-theme',
      label: isDark ? 'Switch to light theme' : 'Switch to dark theme',
      hint: 'Action',
      Icon: isDark ? HomeIcons.Sun : HomeIcons.Moon,
      keywords: 'theme dark light appearance',
      run: () => setThemePreference(isDark ? 'light' : 'dark'),
    },
    {
      id: 'open-quick-guide',
      label: 'Quick guide',
      hint: 'Action',
      Icon: HomeIcons.Compass,
      keywords: 'guide help tour intro onboarding what is this',
      run: () => setGuideOpen(true),
    },
    // Only where there is something to replay. Home falls through to the quick
    // guide; Stacks answers this from its own header button, so offering a
    // dead command on those screens would be worse than offering none.
    ...(active === 'home' || SPACE_INTROS[active]
      ? [
          {
            id: 'open-space-intro',
            label: `How ${spaceById(active).label} works`,
            hint: 'Action',
            Icon: HomeIcons.Sparkles,
            keywords: 'demo intro walkthrough explain what is this space help',
            run: openIntroForActive,
          },
        ]
      : []),
    // Beta testers need a one-keystroke way to report what broke. Until now the
    // only path on the reading Home was account menu → Help & feedback → the
    // Settings space, and `FeedbackDialog` was mounted on the legacy `/inbox`
    // only, so `/home` had no direct route to it at all.
    {
      id: 'send-feedback',
      label: 'Send feedback',
      hint: 'Action',
      Icon: HomeIcons.MessageSquare,
      keywords: 'feedback bug report idea broken problem beta support',
      run: () => setFeedbackOpen(true),
    },
  ];

  if (!user) return null;
  // First-run was never finished (closed the tab mid-signup, say). Without this
  // the user is stranded forever: nothing else reads `onboardingStep`, so they'd
  // never pick interests, never get the welcome issue, and land on a cold Home.
  if (!onboarded) return <Navigate to="/onboarding" replace />;
  const name = displayNameFor(user);
  const greetingName = greetingNameFor(user);

  return (
    <div className="flex h-screen flex-col bg-[color:var(--n-50)] text-[color:var(--n-900)]">
      <BetaBanner onFeedback={() => setFeedbackOpen(true)} />
      {/* The rail/canvas row. `min-h-0` is load-bearing: without it this flex
          child takes its content's height, the canvas never becomes the
          scroll container, and the whole page scrolls instead. */}
      <div className="flex min-h-0 flex-1">
        <HomeRail
          active={active}
          onSelect={selectSpace}
          initials={initialsFor(name)}
          account={{ email: user.email, displayName: name, avatarUrl: user.avatarUrl }}
          onLogout={logout}
          onOpenGuide={() => setGuideOpen(true)}
        />
        <main
          ref={canvasRef}
          className="min-w-0 flex-1 overflow-y-auto"
          aria-label={spaceById(active).label}
        >
          <SpaceIntroProvider value={introContext}>
            {active === 'home' ? (
              <HomeSpace
                name={greetingName}
                onOpenSpace={setActive}
                onOpenReader={setReaderId}
                onOpenPalette={() => setPaletteOpen(true)}
              />
            ) : active === 'intelligence' ? (
              <IntelligenceSpace onOpenReader={setReaderId} onOpenSpace={setActive} />
            ) : active === 'money' ? (
              <MoneySpace />
            ) : active === 'discover' ? (
              <DiscoverSpace />
            ) : active === 'library' ? (
              <LibrarySpace onOpenReader={setReaderId} />
            ) : active === 'stacks' ? (
              <StacksSpace />
            ) : active === 'settings' ? (
              <SettingsSpace />
            ) : (
              <AssistantSpace />
            )}
          </SpaceIntroProvider>
        </main>
      </div>
      <ReaderOverlay issueId={readerId} onClose={() => setReaderId(null)} />
      <CommandPalette
        open={paletteOpen}
        commands={commands}
        onClose={() => setPaletteOpen(false)}
      />
      <HomeGuide open={guideOpen} onClose={() => setGuideOpen(false)} />
      {/* Keyed by space so switching restarts at beat 1 rather than resuming a
          different space's demo part-way through. */}
      <SpaceIntro
        key={introSpace ?? 'none'}
        space={introSpace}
        open={introSpace !== null}
        onClose={() => setIntroSpace(null)}
      />
      <FeedbackDialog open={feedbackOpen} onClose={() => setFeedbackOpen(false)} />
      <MilestoneWatcher />
    </div>
  );
}
