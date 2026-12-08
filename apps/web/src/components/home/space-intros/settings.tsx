import { HomeIcons } from '@nevarro/ui';
import type { WalkthroughStep } from '../../common/IntroWalkthrough';
import { MockCard, MockChip, MockLabel, MockLine } from './mocks';

/**
 * The first-run demo for Settings — **two beats, not three.**
 *
 * Settings is the one space a reader can mostly work out by scrolling it, so
 * the demo's job is smaller: say that everything is on one page (rather than
 * buried in sub-pages), and point at the two groups people look for and miss.
 * Padding this to three beats would make the shortest-value space the longest
 * interruption.
 */
export const SETTINGS_INTRO = {
  eyebrow: 'What’s in Settings',
  finalCta: 'Have a look',
  steps: [
    {
      title: 'All of it on one page',
      body: 'Profile, reading, digest schedule, notifications, billing and account deletion are sections of a single scroll — no sub-pages to hunt through. Links from elsewhere in the app jump straight to the right section.',
      mock: <SectionsMock />,
    },
    {
      title: 'Including how the app feels',
      body: '“Sound & motion” turns off animation and effects, “Shortcuts” lets you rebind any key, and “Interests” re-tunes what Discover recommends when your reading changes.',
      mock: <FeelMock />,
    },
  ] satisfies WalkthroughStep[],
};

/* -------------------------------------------------------------------------- */
/*  Decorative mocks — token-driven CSS miniatures, no image fetch.           */
/* -------------------------------------------------------------------------- */

/** Beat 1 — the section stack, as one continuous page. */
function SectionsMock() {
  return (
    <MockCard>
      <div className="flex flex-col gap-1.5">
        {['Profile', 'Reading', 'Digest', 'Notifications', 'Billing'].map((name, i) => (
          <div
            key={name}
            className="flex items-center gap-2 rounded-lg border border-[color:var(--n-200)] px-2 py-1.5"
          >
            <span className="text-[9px] font-semibold text-[color:var(--n-900)]">{name}</span>
            <span className="ml-auto">
              <MockLine w="w-8" tone={i === 4 ? 'var(--n-200)' : 'var(--n-300)'} />
            </span>
          </div>
        ))}
      </div>
    </MockCard>
  );
}

/** Beat 2 — a toggle, a rebindable chord, an interest chip. */
function FeelMock() {
  return (
    <MockCard>
      <MockLabel>Sound &amp; motion</MockLabel>
      <div className="mt-1.5 flex items-center gap-2">
        <span className="text-[9px] text-[color:var(--n-900)]">Reduce motion</span>
        <span className="ml-auto flex h-3.5 w-6 items-center rounded-full bg-[color:var(--accent)] px-0.5">
          <span className="ml-auto h-2.5 w-2.5 rounded-full bg-[color:var(--n-50)]" />
        </span>
      </div>
      <div className="mt-2.5 border-t border-[color:var(--n-200)] pt-2">
        <MockLabel>Shortcuts</MockLabel>
        <div className="mt-1.5 flex items-center gap-2">
          <HomeIcons.Command
            size={11}
            strokeWidth={1.8}
            className="text-[color:var(--text-muted)]"
          />
          <span className="rounded border border-[color:var(--n-300)] px-1.5 py-0.5 text-[8px] font-semibold text-[color:var(--n-700)]">
            ⌘K
          </span>
          <span className="ml-auto">
            <MockChip tone="var(--accent)">Rebind</MockChip>
          </span>
        </div>
      </div>
    </MockCard>
  );
}
