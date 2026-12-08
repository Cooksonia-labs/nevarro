import { HomeIcons } from '@nevarro/ui';
import { IntroWalkthrough, type WalkthroughStep } from '../common/IntroWalkthrough';
import { ALL_SPACES } from './spaces';
import { BETA } from '../../lib/beta';

export interface HomeGuideProps {
  open: boolean;
  onClose: () => void;
}

/**
 * The first-run quick guide — four beats explaining what Nevarro is, shown once
 * per browser the first time someone lands on the reading Home.
 *
 * It exists because the app's whole surface hides behind an icon-only 68px
 * rail: a new account can read the list in front of them, but has no way to
 * learn that Intelligence, Stacks, Discover or the spend view exist short of
 * hovering eight glyphs one at a time. Beat 2 is the load-bearing one — it's
 * the only place in the product where the rail is ever named.
 *
 * The mocks are decorative CSS miniatures (`aria-hidden` via the shell) in the
 * same idiom as `StacksIntro` — no image fetch, all token colours, so light and
 * dark both work and nothing is added to the bundle.
 */
/**
 * Exported so tests derive the beat count instead of hardcoding it — the beta
 * adds a closing beat, so the length is 4 or 5 depending on `BETA`.
 */
export const STEPS: WalkthroughStep[] = [
  {
    title: 'Everything you read, in one calm place',
    body: 'Subscribe in-app and every edition lands here — no forwarding rules, no inbox filters. Home opens on the one piece worth starting with, then what’s up next.',
    mock: <StartHereMock />,
  },
  {
    title: 'The rail on the left is the whole app',
    body: 'Each icon is a space. You can always get back to Home with the mark at the top, and ⌘K jumps to any of them by name.',
    mock: <RailMock />,
  },
  {
    title: 'Read it, save it — it learns',
    body: 'Open anything to read it distraction-free; save it for later or archive it in a tap. The 👍 / 👎 on the top pick teaches Nevarro what to lead with tomorrow.',
    mock: <ReadMock />,
  },
  {
    title: 'Find more — and see what it costs',
    body: 'Discover finds your next newsletter by topic or name. Newsletters & spend totals what you actually pay and flags the subscriptions that aren’t earning their keep.',
    mock: <SpendMock />,
  },
  // Last beat on purpose: the first four sell the product, this one sets
  // expectations. A tester who knows they're on a beta forgives a rough edge
  // and reports it; one who doesn't just leaves.
  ...(BETA
    ? [
        {
          title: 'You’re on the public beta',
          body: 'Everything is free while we’re here, and some of it is still rough. If something breaks or feels wrong, tell us from the strip at the top — or press ⌘K and type “feedback”. It goes straight to the people building this.',
          mock: <BetaMock />,
        },
      ]
    : []),
];

export function HomeGuide({ open, onClose }: HomeGuideProps) {
  return (
    <IntroWalkthrough
      open={open}
      onClose={onClose}
      eyebrow="Quick guide"
      Icon={HomeIcons.Compass}
      steps={STEPS}
      finalCta="Start reading"
      testIdPrefix="home-guide"
    />
  );
}

/* -------------------------------------------------------------------------- */
/*  Decorative mocks — token-driven CSS miniatures, no image fetch.           */
/* -------------------------------------------------------------------------- */

/** Step 1 — the "Start here" hero over two queued reads. */
function StartHereMock() {
  return (
    <div className="w-full max-w-[270px]">
      <div className="rounded-xl border border-[color:var(--accent)]/25 bg-[color:var(--accent)]/[0.08] p-2.5">
        <div className="flex items-center gap-1.5 text-[8px] font-bold uppercase tracking-wider text-[color:var(--text-muted)]">
          <HomeIcons.Sparkles size={9} strokeWidth={2} className="text-[color:var(--accent)]" />
          Start here
        </div>
        <div className="mt-1.5 h-2 w-11/12 rounded-full bg-[color:var(--n-400)]" />
        <div className="mt-1 h-2 w-2/3 rounded-full bg-[color:var(--n-300)]" />
        <span className="mt-2 inline-block rounded-full bg-[color:var(--accent)] px-2 py-[3px] text-[8px] font-semibold text-[color:var(--n-50)]">
          Read now
        </span>
      </div>
      <div className="mt-2 text-[8px] font-bold uppercase tracking-wider text-[color:var(--text-muted)]">
        Up next
      </div>
      <div className="mt-1 flex flex-col gap-1">
        {['var(--success)', 'var(--spend)'].map((tint) => (
          <div key={tint} className="flex items-center gap-1.5">
            <span
              className="h-4 w-4 shrink-0 rounded-full opacity-80"
              style={{ background: tint }}
            />
            <span className="h-1.5 flex-1 rounded-full bg-[color:var(--n-300)]" />
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Step 2 — the rail, named. Labels come straight from `spaces.tsx`, the same
 * source the real rail renders from, so the guide can't drift from the product.
 *
 * Column-flow, not row-flow: the rail is a vertical strip, so each column has
 * to be a contiguous top-to-bottom run of it. Filling row-major put Home above
 * Assistant above Stacks in the left column — an order that exists nowhere in
 * the product.
 */
function RailMock() {
  return (
    <div className="grid w-full max-w-[290px] grid-flow-col grid-rows-4 gap-x-3 gap-y-[5px]">
      {ALL_SPACES.map((space) => (
        <div key={space.id} className="flex items-center gap-1.5">
          <span className="grid h-[18px] w-[18px] shrink-0 place-items-center rounded-md bg-[color:var(--n-200)] text-[color:var(--accent)]">
            <space.Icon size={11} strokeWidth={1.9} />
          </span>
          <span className="truncate text-[9.5px] font-semibold text-[color:var(--n-900)]">
            {space.label}
          </span>
        </div>
      ))}
    </div>
  );
}

/** Step 3 — a read with its save/archive controls and the taste thumbs. */
function ReadMock() {
  return (
    <div className="w-full max-w-[250px] rounded-xl border border-[color:var(--n-200)] bg-[color:var(--n-50)] p-3">
      <div className="h-2 w-3/4 rounded-full bg-[color:var(--n-400)]" />
      <div className="mt-2 flex flex-col gap-1">
        {['w-full', 'w-11/12', 'w-10/12', 'w-2/3'].map((w) => (
          <span key={w} className={`block h-1 rounded-full bg-[color:var(--n-200)] ${w}`} />
        ))}
      </div>
      <div className="mt-3 flex items-center gap-1.5 border-t border-[color:var(--n-200)] pt-2.5">
        <span className="grid h-6 w-6 place-items-center rounded-lg bg-[color:var(--n-200)] text-[color:var(--accent)]">
          <HomeIcons.BookOpen size={11} strokeWidth={1.9} />
        </span>
        <span className="grid h-6 w-6 place-items-center rounded-lg bg-[color:var(--n-200)] text-[color:var(--text-muted)]">
          <HomeIcons.Archive size={11} strokeWidth={1.9} />
        </span>
        <span className="ml-auto flex gap-1">
          <span className="grid h-6 w-6 place-items-center rounded-lg border border-[color:var(--n-300)] text-[color:var(--text-muted)]">
            <HomeIcons.ThumbsUp size={11} strokeWidth={1.9} />
          </span>
          <span className="grid h-6 w-6 place-items-center rounded-lg border border-[color:var(--n-300)] text-[color:var(--text-muted)]">
            <HomeIcons.ThumbsDown size={11} strokeWidth={1.9} />
          </span>
        </span>
      </div>
    </div>
  );
}

/** Step 4 — a discovery result beside the monthly spend total. */
function BetaMock() {
  return (
    <div className="w-full max-w-[290px] overflow-hidden rounded-xl border border-[color:var(--n-200)] bg-[color:var(--n-50)]">
      <div className="flex items-center gap-1.5 border-b border-[color:var(--n-200)] bg-[color:var(--n-100)] px-2 py-1.5">
        <span className="rounded bg-[color:var(--accent)] px-1 py-[1px] text-[7px] font-semibold uppercase tracking-wide text-[color:var(--n-50)]">
          Beta
        </span>
        <span className="h-1 flex-1 rounded-full bg-[color:var(--n-300)]" />
        <span className="text-[7px] font-semibold text-[color:var(--accent)]">Tell us</span>
      </div>
      <div className="space-y-1.5 p-2.5">
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex items-center gap-1.5">
            <span className="h-3.5 w-3.5 shrink-0 rounded-full bg-[color:var(--n-200)]" />
            <span className="h-1 flex-1 rounded-full bg-[color:var(--n-300)]" />
          </div>
        ))}
      </div>
    </div>
  );
}

function SpendMock() {
  return (
    <div className="flex w-full max-w-[290px] items-stretch gap-2">
      <div className="flex-1 rounded-xl border border-[color:var(--n-200)] bg-[color:var(--n-50)] p-2.5">
        <div className="flex items-center gap-1.5 rounded-full border border-[color:var(--n-200)] px-2 py-1">
          <HomeIcons.Search size={10} strokeWidth={2} className="text-[color:var(--text-muted)]" />
          <span className="h-1 flex-1 rounded-full bg-[color:var(--n-300)]" />
        </div>
        {['var(--accent)', 'var(--success)'].map((tint) => (
          <div key={tint} className="mt-1.5 flex items-center gap-1.5">
            <span
              className="h-4 w-4 shrink-0 rounded-full opacity-80"
              style={{ background: tint }}
            />
            <span className="h-1 flex-1 rounded-full bg-[color:var(--n-300)]" />
            <span className="rounded border border-[color:var(--n-300)] px-1 py-[1px] text-[7px] font-semibold text-[color:var(--n-700)]">
              Add
            </span>
          </div>
        ))}
      </div>
      <div className="flex w-[92px] shrink-0 flex-col justify-center rounded-xl border border-[color:var(--n-200)] bg-[color:var(--n-50)] p-2.5">
        <span className="text-[8px] font-bold uppercase tracking-wider text-[color:var(--text-muted)]">
          Per month
        </span>
        <span className="font-mono text-base font-semibold tabular-nums text-[color:var(--n-900)]">
          $24
        </span>
        <span className="mt-1 flex items-center gap-1 text-[8px] font-semibold text-[color:var(--success)]">
          <HomeIcons.TrendingDown size={9} strokeWidth={2} />1 to prune
        </span>
      </div>
    </div>
  );
}
