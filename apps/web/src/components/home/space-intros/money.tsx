import type { WalkthroughStep } from '../../common/IntroWalkthrough';
import { MockCard, MockChip, MockDot, MockLabel, MockLine, MockStat, TINTS } from './mocks';

/**
 * The first-run demo for "Newsletters & spend".
 *
 * This is the product's differentiator and the space most likely to be read as
 * a plain billing page. The point it has to land is the middle beat: the
 * verdict comes from what you actually opened, not from what you pay.
 *
 * It must not imply you can cancel from here — this slice is read-only
 * intelligence and the cancel/swap actions deep-link to the manage page.
 */
export const MONEY_INTRO = {
  eyebrow: 'How spend works',
  finalCta: 'See what I pay',
  steps: [
    {
      title: 'What newsletters actually cost you',
      body: 'Every paid subscription Nevarro knows about, added up — monthly and annually, in one number. Most people are carrying at least one they had forgotten about.',
      mock: <SpendMock />,
    },
    {
      title: 'And whether each one earns it',
      body: 'Every subscription gets a verdict based on how much of it you actually open and read. A weekly you devour and a daily you archive unread cost the same and are not worth the same.',
      mock: <VerdictMock />,
    },
    {
      title: 'So you know what to cut',
      body: 'The ones you’re not reading get called out, with a cheaper or free publication on the same subject where one exists. Cancelling and swapping happen on the subscriptions page — this space tells you which to do.',
      mock: <PruneMock />,
    },
  ] satisfies WalkthroughStep[],
};

/* -------------------------------------------------------------------------- */
/*  Decorative mocks — token-driven CSS miniatures, no image fetch.           */
/* -------------------------------------------------------------------------- */

/** Beat 1 — the KPI row at the head of the space. */
function SpendMock() {
  return (
    <div className="flex w-full max-w-[268px] flex-col gap-2.5">
      <div className="flex gap-2">
        <MockStat label="Monthly" value="$47" tone="var(--spend)" />
        <MockStat label="Yearly" value="$564" tone="var(--spend)" />
      </div>
      <MockCard className="!p-2.5">
        <div className="flex flex-col gap-1.5">
          {TINTS.map((tint, i) => (
            <div key={tint} className="flex items-center gap-2">
              <MockDot tint={tint} size="h-4 w-4" />
              <MockLine w="w-1/2" />
              <span className="ml-auto shrink-0">
                <MockChip tone="var(--spend)">{['$15', '$12', '$20'][i]}</MockChip>
              </span>
            </div>
          ))}
        </div>
      </MockCard>
    </div>
  );
}

/** Beat 2 — the value verdict, driven by reading rather than price. */
function VerdictMock() {
  return (
    <MockCard>
      <MockLabel>Worth it?</MockLabel>
      <div className="mt-2 flex flex-col gap-2">
        {[
          { tint: TINTS[1]!, verdict: 'Great value', tone: 'var(--success)', read: 'Read 9 of 10' },
          { tint: TINTS[2]!, verdict: 'Rarely read', tone: 'var(--spend)', read: 'Read 1 of 12' },
        ].map(({ tint, verdict, tone, read }) => (
          <div key={verdict} className="flex items-center gap-2">
            <MockDot tint={tint} />
            <span className="min-w-0 flex-1">
              <MockLine w="w-2/3" />
              <span className="mt-1 block text-[8px] text-[color:var(--text-muted)]">{read}</span>
            </span>
            <MockChip tone={tone}>{verdict}</MockChip>
          </div>
        ))}
      </div>
    </MockCard>
  );
}

/** Beat 3 — the prune candidate, with the swap offered beside it. */
function PruneMock() {
  return (
    <MockCard>
      <div className="flex items-center gap-2">
        <MockDot tint={TINTS[2]!} />
        <span className="min-w-0 flex-1">
          <MockLine w="w-2/3" />
          <MockLine w="w-1/3" tone="var(--n-200)" className="mt-1" />
        </span>
        <MockChip tone="var(--spend)">$20/mo</MockChip>
      </div>
      <div className="mt-2.5 flex items-center gap-1.5 rounded-lg bg-[color:var(--n-100)] px-2 py-1.5">
        <MockDot tint={TINTS[1]!} size="h-4 w-4" />
        <MockLabel>Similar, free</MockLabel>
        <span className="ml-auto shrink-0">
          <MockChip tone="var(--success)" filled>
            Swap
          </MockChip>
        </span>
      </div>
    </MockCard>
  );
}
