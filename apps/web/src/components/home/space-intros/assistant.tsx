import { HomeIcons } from '@nevarro/ui';
import type { WalkthroughStep } from '../../common/IntroWalkthrough';
import { MockCard, MockChip, MockDot, MockLabel, MockLine, TINTS } from './mocks';

/**
 * The first-run demo for the Assistant.
 *
 * **Ask is the only capability this may describe.** The space used to carry a
 * grid of "Soon" cards — summaries, translate, task extraction, an agent — that
 * advertised work which isn't built; they were deleted precisely because a
 * roadmap rendered as product is a lie to the user. A beat here promising any
 * of them would reintroduce that through the back door. Ship the capability,
 * then add the beat.
 */
export const ASSISTANT_INTRO = {
  eyebrow: 'How the Assistant works',
  finalCta: 'Ask something',
  steps: [
    {
      title: 'Ask across everything you’ve read',
      body: 'One question, answered from the editions sitting in your library — “what did I miss on interest rates?”, “who keeps writing about this?”. It searches what you actually received, not the open web.',
      mock: <AskMock />,
    },
    {
      title: 'Every answer shows its sources',
      body: 'Claims come back with numbered citations pointing at the issues they came from, so you can open the original and check. Nothing is asserted without something behind it.',
      mock: <CiteMock />,
    },
    {
      title: 'One conversation, kept',
      body: 'This space, the floating Ask button and the reader are the same chat — switch surfaces and the thread comes with you. It’s saved, so a reload picks up where you left off, and you can delete it whenever.',
      mock: <ThreadMock />,
    },
  ] satisfies WalkthroughStep[],
};

/* -------------------------------------------------------------------------- */
/*  Decorative mocks — token-driven CSS miniatures, no image fetch.           */
/* -------------------------------------------------------------------------- */

/** Beat 1 — the ask bar over the corpus it searches. */
function AskMock() {
  return (
    <div className="flex w-full max-w-[268px] flex-col gap-2.5">
      <div className="flex items-center gap-2 rounded-full border border-[color:var(--accent)] bg-[color:var(--n-50)] px-3 py-2">
        <HomeIcons.Sparkles size={12} strokeWidth={1.8} className="text-[color:var(--accent)]" />
        <span className="truncate text-[10px] text-[color:var(--n-900)]">
          What did I miss on rates?
        </span>
      </div>
      <MockLabel>Searching 42 editions</MockLabel>
      <div className="flex gap-1.5">
        {[...TINTS, 'var(--accent)', 'var(--success)'].map((tint, i) => (
          <MockDot key={i} tint={tint} size="h-4 w-4" />
        ))}
      </div>
    </div>
  );
}

/** Beat 2 — prose carrying `[n]` markers, with the sources listed under it. */
function CiteMock() {
  return (
    <MockCard>
      <div className="flex flex-col gap-1.5">
        <MockLine w="w-full" />
        <div className="flex items-center gap-1">
          <MockLine w="w-2/3" />
          <MockChip tone="var(--accent)">1</MockChip>
        </div>
        <div className="flex items-center gap-1">
          <MockLine w="w-1/2" />
          <MockChip tone="var(--accent)">2</MockChip>
        </div>
      </div>
      <div className="mt-2.5 border-t border-[color:var(--n-200)] pt-2">
        <MockLabel>Sources</MockLabel>
        <div className="mt-1.5 flex flex-col gap-1.5">
          {TINTS.slice(0, 2).map((tint, i) => (
            <div key={tint} className="flex items-center gap-1.5">
              <MockChip tone="var(--accent)">{i + 1}</MockChip>
              <MockDot tint={tint} size="h-3.5 w-3.5" />
              <MockLine w="w-1/2" />
            </div>
          ))}
        </div>
      </div>
    </MockCard>
  );
}

/** Beat 3 — three surfaces, one saved thread. */
function ThreadMock() {
  return (
    <div className="flex w-full max-w-[268px] flex-col items-center gap-2.5">
      <div className="grid w-full grid-cols-3 gap-2">
        {['Assistant', 'Dock', 'Reader'].map((name) => (
          <div
            key={name}
            className="flex flex-col items-center gap-1 rounded-lg border border-[color:var(--n-200)] bg-[color:var(--n-50)] py-1.5"
          >
            <HomeIcons.Sparkles
              size={11}
              strokeWidth={1.8}
              className="text-[color:var(--text-muted)]"
            />
            <span className="text-[8px] font-semibold text-[color:var(--n-700)]">{name}</span>
          </div>
        ))}
      </div>
      <MockCard className="!p-2.5">
        <div className="flex items-center gap-2">
          <MockChip tone="var(--success)" filled>
            Saved
          </MockChip>
          <MockLine w="w-1/2" />
        </div>
      </MockCard>
    </div>
  );
}
