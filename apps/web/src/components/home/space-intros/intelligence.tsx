import { HomeIcons } from '@nevarro/ui';
import type { WalkthroughStep } from '../../common/IntroWalkthrough';
import { MockCard, MockChip, MockDot, MockLabel, MockLine, MockRow, TINTS } from './mocks';

/**
 * The first-run demo for Intelligence.
 *
 * This space is the least self-explanatory in the app: it renders either a
 * column of AI cards or an empty state, and neither says where the content came
 * from, why the order is what it is, or why it might be blank. A reader landing
 * here asks "what is going on" — that is the sentence this walkthrough answers.
 *
 * The copy describes the **grouped** feed (`stories`, `windowHours`), not the
 * one-card-per-edition shape the space had before grouping shipped.
 */
export const INTELLIGENCE_INTRO = {
  eyebrow: 'How Intelligence works',
  finalCta: 'Show me today',
  steps: [
    {
      title: 'Every edition, read for you',
      body: 'As each newsletter arrives, Nevarro reads it and writes down three things: what actually happened, why it matters, and anything worth acting on. You get the substance without opening all of them.',
      mock: <SummaryMock />,
    },
    {
      title: 'One story, not five copies of it',
      body: 'When several of your newsletters cover the same thing, they collapse into a single card — the fullest account leads, and the others are listed underneath. No scrolling past the same headline four times.',
      mock: <GroupMock />,
    },
    {
      title: 'Ranked by importance, not arrival',
      body: 'This covers roughly the last 36 hours, ordered by how much each story matters rather than when it landed. Quiet day, or nothing delivered in that window, and the space says so instead of inventing filler.',
      mock: <RankMock />,
    },
  ] satisfies WalkthroughStep[],
};

/* -------------------------------------------------------------------------- */
/*  Decorative mocks — token-driven CSS miniatures, no image fetch.           */
/* -------------------------------------------------------------------------- */

/** Beat 1 — the three-part shape of a single summary. */
function SummaryMock() {
  return (
    <MockCard>
      <div className="flex items-center gap-2">
        <MockDot tint={TINTS[0]!} />
        <MockLine w="w-2/3" />
      </div>
      <div className="mt-3 flex flex-col gap-2">
        {['What happened', 'Why it matters', 'Worth doing'].map((label, i) => (
          <div key={label}>
            <MockLabel>{label}</MockLabel>
            <MockLine w={i === 2 ? 'w-1/2' : 'w-full'} className="mt-1" />
          </div>
        ))}
      </div>
    </MockCard>
  );
}

/**
 * Beat 2 — three separate newsletters running the same story, collapsing into
 * one card.
 *
 * The first cut drew only the result (a card plus an "also in 3" strip), which
 * left the stage half-empty and, worse, showed the *outcome* of grouping
 * without the duplication it spares you. Rendering the before-and-after is the
 * whole point of the beat.
 */
function GroupMock() {
  return (
    <div className="flex w-full max-w-[268px] flex-col items-center gap-1.5">
      <div className="w-full opacity-45">
        {TINTS.map((tint) => (
          <div key={tint} className="mt-1 flex items-center gap-2 first:mt-0">
            <MockDot tint={tint} size="h-3.5 w-3.5" />
            <MockLine w="w-full" />
          </div>
        ))}
      </div>

      {/* The fold: three headlines in, one card out. */}
      <HomeIcons.ChevronRight
        size={13}
        strokeWidth={2}
        className="rotate-90 text-[color:var(--text-muted)]"
      />

      <MockCard className="!p-2.5">
        <div className="flex items-center gap-2">
          <MockDot tint={TINTS[0]!} />
          <span className="min-w-0 flex-1">
            <MockLine w="w-full" />
            <MockLine w="w-2/3" tone="var(--n-200)" className="mt-1" />
          </span>
        </div>
        <div className="mt-2 flex items-center gap-1.5 rounded-lg bg-[color:var(--n-100)] px-2 py-1">
          <div className="flex -space-x-1.5">
            {TINTS.map((tint) => (
              <MockDot key={tint} tint={tint} size="h-3.5 w-3.5" />
            ))}
          </div>
          <MockLabel>Also in 3 newsletters</MockLabel>
        </div>
      </MockCard>
    </div>
  );
}

/** Beat 3 — the ranked column, stamped with the window it covers. */
function RankMock() {
  return (
    <MockCard>
      <div className="mb-2 flex items-center justify-between">
        <MockLabel>Most important first</MockLabel>
        <MockChip tone="var(--accent)">Last 36h</MockChip>
      </div>
      <div className="flex flex-col gap-1.5">
        {TINTS.map((tint, i) => (
          <div key={tint} className="flex items-center gap-2">
            <span className="w-2 text-[9px] font-semibold text-[color:var(--text-muted)]">
              {i + 1}
            </span>
            <MockRow tint={tint} className="flex-1" />
          </div>
        ))}
      </div>
    </MockCard>
  );
}
