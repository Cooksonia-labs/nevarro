import { HomeIcons } from '@nevarro/ui';
import type { WalkthroughStep } from '../../common/IntroWalkthrough';
import { MockCard, MockChip, MockLabel, MockLine, MockRow, TINTS } from './mocks';

/**
 * The first-run demo for the Library — "your second brain".
 *
 * The space opens on a search box, two shelves and a category strip, which
 * between them look like three unrelated widgets. The through-line is that
 * nothing you have ever been sent leaves: this says so.
 */
export const LIBRARY_INTRO = {
  eyebrow: 'How the Library works',
  finalCta: 'Browse my library',
  steps: [
    {
      title: 'Everything you’ve ever been sent',
      body: 'Every edition that reached you stays here and stays searchable — archived, read, or never opened. Search by word, sender or topic and pull back something from months ago.',
      mock: <SearchMock />,
    },
    {
      title: 'Two shelves that keep themselves',
      body: '“Saved” is what you deliberately kept. “Up next” is what’s still unread. Neither needs filing — saving an edition anywhere in the app puts it on the shelf.',
      mock: <ShelvesMock />,
    },
    {
      title: 'Or browse by subject',
      body: 'Categories collect everything you’ve received on one topic across every newsletter you take, so you can read a subject rather than a sender.',
      mock: <CategoryMock />,
    },
  ] satisfies WalkthroughStep[],
};

/* -------------------------------------------------------------------------- */
/*  Decorative mocks — token-driven CSS miniatures, no image fetch.           */
/* -------------------------------------------------------------------------- */

/** Beat 1 — a query and what it pulls back. */
function SearchMock() {
  return (
    <div className="flex w-full max-w-[268px] flex-col gap-2.5">
      <div className="flex items-center gap-2 rounded-full border border-[color:var(--n-300)] bg-[color:var(--n-50)] px-3 py-1.5">
        <HomeIcons.Search size={12} strokeWidth={1.8} className="text-[color:var(--text-muted)]" />
        <span className="text-[10px] text-[color:var(--n-900)]">interest rates</span>
      </div>
      <MockCard className="!p-2.5">
        <div className="flex flex-col gap-2">
          {TINTS.map((tint) => (
            <MockRow key={tint} tint={tint} />
          ))}
        </div>
      </MockCard>
    </div>
  );
}

/** Beat 2 — the two real shelves, with their counts. */
function ShelvesMock() {
  return (
    <div className="grid w-full max-w-[268px] grid-cols-2 gap-2.5">
      {[
        { name: 'Saved', count: '18', Icon: HomeIcons.BookOpen, tint: 'var(--accent)' },
        { name: 'Up next', count: '7', Icon: HomeIcons.Clock, tint: 'var(--success)' },
      ].map(({ name, count, Icon, tint }) => (
        <div
          key={name}
          className="rounded-xl border border-[color:var(--n-200)] bg-[color:var(--n-50)] p-2.5"
        >
          <span
            className="grid h-6 w-6 place-items-center rounded-lg"
            style={{ background: `color-mix(in srgb, ${tint} 14%, transparent)`, color: tint }}
          >
            <Icon size={12} strokeWidth={1.8} />
          </span>
          <div className="mt-2 text-[11px] font-semibold text-[color:var(--n-900)]">{name}</div>
          <div className="text-[9px] text-[color:var(--text-muted)]">{count} editions</div>
        </div>
      ))}
    </div>
  );
}

/** Beat 3 — subject chips over a mixed-sender result set. */
function CategoryMock() {
  return (
    <div className="flex w-full max-w-[268px] flex-col gap-2.5">
      <div className="flex flex-wrap gap-1.5">
        <MockChip tone="var(--accent)" filled>
          Economics
        </MockChip>
        <MockChip>Design</MockChip>
        <MockChip>Climate</MockChip>
        <MockChip>Tech</MockChip>
      </div>
      <MockCard className="!p-2.5">
        <MockLabel>Economics · 24 editions</MockLabel>
        <div className="mt-2 flex flex-col gap-1.5">
          {TINTS.map((tint) => (
            <div key={tint} className="flex items-center gap-2">
              <span
                className="h-4 w-4 shrink-0 rounded-full opacity-80"
                style={{ background: tint }}
              />
              <MockLine w="w-2/3" />
            </div>
          ))}
        </div>
      </MockCard>
    </div>
  );
}
