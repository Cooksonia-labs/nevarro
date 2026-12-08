import type { WalkthroughStep } from '../../common/IntroWalkthrough';
import { MockCard, MockChip, MockDot, MockLabel, MockLine, TINTS } from './mocks';

/**
 * The first-run demo for Discover.
 *
 * Beat order follows the space itself: creators lead, because a reader
 * recognises a person before they recognise a publication. Copy must not
 * promise ratings or creator profiles — those need backend that doesn't exist.
 */
export const DISCOVER_INTRO = {
  eyebrow: 'How Discover works',
  finalCta: 'Find something to read',
  steps: [
    {
      title: 'Start from a name you know',
      body: 'The top row is writers other readers follow. Pick one and the catalog searches their name, so you land on what they actually publish — usually faster than remembering what the newsletter is called.',
      mock: <CreatorsMock />,
    },
    {
      title: 'Picks that say why they’re here',
      body: 'Below that, newsletters chosen from what you already read — each one carries the reason it surfaced. Subscribe in a tap, and editions start arriving in your inbox straight away.',
      mock: <ReasonMock />,
    },
    {
      title: 'And cheaper ways to read the same thing',
      body: 'For the paid newsletters you take, Nevarro looks for free or cheaper publications covering the same ground, so you can compare before the next renewal.',
      mock: <AlternativesMock />,
    },
  ] satisfies WalkthroughStep[],
};

/* -------------------------------------------------------------------------- */
/*  Decorative mocks — token-driven CSS miniatures, no image fetch.           */
/* -------------------------------------------------------------------------- */

/** Beat 1 — the horizontally-scrolling creators row. */
function CreatorsMock() {
  return (
    <div className="flex w-full max-w-[268px] flex-col gap-2">
      <MockLabel>Creators</MockLabel>
      <div className="flex gap-2.5">
        {[...TINTS, 'var(--accent)'].map((tint, i) => (
          <div key={i} className="flex w-[54px] shrink-0 flex-col items-center gap-1.5">
            <MockDot tint={tint} size="h-10 w-10" />
            <MockLine w="w-4/5" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Beat 2 — a recommendation with its reason and the subscribe affordance. */
function ReasonMock() {
  return (
    <MockCard>
      <div className="flex items-center gap-2">
        <MockDot tint={TINTS[0]!} size="h-7 w-7" />
        <span className="min-w-0 flex-1">
          <MockLine w="w-3/4" />
          <MockLine w="w-1/2" tone="var(--n-200)" className="mt-1" />
        </span>
        <MockChip tone="var(--accent)" filled>
          Subscribe
        </MockChip>
      </div>
      <div className="mt-2.5 rounded-lg bg-[color:var(--n-100)] px-2 py-1.5">
        <MockLabel>Because you read 3 economics newsletters</MockLabel>
      </div>
    </MockCard>
  );
}

/** Beat 3 — a paid subscription beside a free publication on the same subject. */
function AlternativesMock() {
  return (
    <MockCard>
      <MockLabel>Same subject, less money</MockLabel>
      <div className="mt-2 flex flex-col gap-1.5">
        <div className="flex items-center gap-2 rounded-lg border border-[color:var(--n-200)] px-2 py-1.5">
          <MockDot tint={TINTS[2]!} size="h-4 w-4" />
          <MockLine w="w-1/2" />
          <span className="ml-auto shrink-0">
            <MockChip tone="var(--spend)">$15/mo</MockChip>
          </span>
        </div>
        <div className="flex items-center gap-2 rounded-lg border border-[color:var(--success)] px-2 py-1.5">
          <MockDot tint={TINTS[1]!} size="h-4 w-4" />
          <MockLine w="w-1/2" />
          <span className="ml-auto shrink-0">
            <MockChip tone="var(--success)" filled>
              Free
            </MockChip>
          </span>
        </div>
      </div>
    </MockCard>
  );
}
