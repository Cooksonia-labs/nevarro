import { HomeIcons } from '@nevarro/ui';
import { IntroWalkthrough, type WalkthroughStep } from '../common/IntroWalkthrough';

export interface StacksIntroProps {
  open: boolean;
  onClose: () => void;
}

/**
 * The first-run demo for Stacks — a three-beat walkthrough of what a stack is,
 * how it grows, and what you can do with it once it exists.
 *
 * Stacks is the one feature in the app whose value isn't legible from an empty
 * state: "Collections you curate" over three empty shelves reads as a filing
 * cabinet, not as a thing worth using. So the first time the space opens, this
 * shows the shape of the payoff instead of asking the reader to imagine it.
 *
 * The mocks are decorative CSS miniatures (`aria-hidden`) in the same idiom as
 * the landing-page feature mocks — no image fetch, all token colours, so light
 * and dark both work and nothing is added to the bundle.
 */
const STEPS: WalkthroughStep[] = [
  {
    title: 'Group what belongs together',
    body: 'A stack is a shelf you name — “Monday econ reads”, “Design systems”, “Things I should understand”. Put any newsletter on it from Discover with “Add to stack”.',
    mock: <ShelfMock />,
  },
  {
    title: 'Grow it past what you already read',
    body: 'Every time you add one, Nevarro offers more in the same subject you don’t follow yet — so a stack turns into a reading list that actually teaches you something.',
    mock: <GrowMock />,
  },
  {
    title: 'Share it, or borrow someone else’s',
    body: 'Turn any stack into a link a friend can open without an account — and browse what other readers have curated in Explore, then save or subscribe to the whole thing in one tap.',
    mock: <ShareMock />,
  },
];

export function StacksIntro({ open, onClose }: StacksIntroProps) {
  return (
    <IntroWalkthrough
      open={open}
      onClose={onClose}
      eyebrow="How stacks work"
      Icon={HomeIcons.Layers}
      steps={STEPS}
      finalCta="Build my first stack"
      testIdPrefix="stacks-intro"
    />
  );
}

/* -------------------------------------------------------------------------- */
/*  Decorative mocks — token-driven CSS miniatures, no image fetch.           */
/* -------------------------------------------------------------------------- */

const TINTS = ['var(--accent)', 'var(--success)', 'var(--spend)'];

/** Step 1 — a named shelf holding three newsletters. */
function ShelfMock() {
  return (
    <div className="w-full max-w-[260px] rounded-xl border border-[color:var(--n-200)] bg-[color:var(--n-50)] p-3">
      <div className="flex items-center gap-2">
        <span className="grid h-7 w-7 place-items-center rounded-lg bg-[color:var(--n-200)] text-[color:var(--n-700)]">
          <HomeIcons.Layers size={14} aria-hidden="true" />
        </span>
        <span className="text-[11px] font-semibold text-[color:var(--n-900)]">
          Monday econ reads
        </span>
      </div>
      <div className="mt-2.5 flex flex-col gap-1.5">
        {TINTS.map((tint) => (
          <div key={tint} className="flex items-center gap-2">
            <span
              className="h-5 w-5 shrink-0 rounded-full opacity-80"
              style={{ background: tint }}
            />
            <span className="flex-1">
              <span className="block h-1.5 w-3/4 rounded-full bg-[color:var(--n-300)]" />
              <span className="mt-1 block h-1.5 w-1/2 rounded-full bg-[color:var(--n-200)]" />
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Step 2 — the suggestion moment: one you added, two offered in the subject. */
function GrowMock() {
  return (
    <div className="w-full max-w-[260px] rounded-xl border border-[color:var(--n-200)] bg-[color:var(--n-50)] p-3">
      <div className="flex items-center gap-2 rounded-lg bg-[color:var(--n-100)] px-2 py-1.5">
        <span
          className="h-5 w-5 shrink-0 rounded-full opacity-80"
          style={{ background: 'var(--accent)' }}
        />
        <span className="h-1.5 flex-1 rounded-full bg-[color:var(--n-300)]" />
        <span className="text-[9px] font-semibold text-[color:var(--success)]">Added</span>
      </div>
      <div className="mt-2.5 text-[9px] font-semibold uppercase tracking-wider text-[color:var(--text-muted)]">
        Go deeper on economics
      </div>
      <div className="mt-1.5 flex flex-col gap-1.5">
        {['var(--success)', 'var(--spend)'].map((tint) => (
          <div
            key={tint}
            className="flex items-center gap-2 rounded-lg border border-[color:var(--n-200)] px-2 py-1.5"
          >
            <span
              className="h-5 w-5 shrink-0 rounded-full opacity-80"
              style={{ background: tint }}
            />
            <span className="h-1.5 flex-1 rounded-full bg-[color:var(--n-300)]" />
            <span className="rounded border border-[color:var(--n-300)] px-1.5 py-0.5 text-[9px] font-semibold text-[color:var(--n-700)]">
              Add
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Step 3 — a share link out, a community shelf back in. */
function ShareMock() {
  return (
    <div className="flex w-full max-w-[280px] flex-col items-center gap-3">
      <div className="flex w-full items-center gap-2 rounded-full border border-[color:var(--n-200)] bg-[color:var(--n-50)] px-3 py-1.5">
        <HomeIcons.Share2
          size={12}
          strokeWidth={1.8}
          className="shrink-0 text-[color:var(--text-muted)]"
        />
        <span className="truncate text-[10px] text-[color:var(--n-900)]">
          nevarroapp.com/stack/7fa2…
        </span>
        <span className="ml-auto shrink-0 rounded-full bg-[color:var(--accent)] px-2 py-0.5 text-[9px] font-semibold text-[color:var(--n-50)]">
          Copy
        </span>
      </div>
      <div className="grid w-full grid-cols-3 gap-2">
        {['Markets', 'Design', 'Ideas'].map((name) => (
          <div
            key={name}
            className="flex flex-col items-center gap-1 rounded-lg border border-[color:var(--n-200)] bg-[color:var(--n-50)] py-2"
          >
            <span className="text-[9px] font-semibold text-[color:var(--n-700)]">{name}</span>
            <span className="h-1 w-8 rounded-full bg-[color:var(--n-300)]" />
          </div>
        ))}
      </div>
    </div>
  );
}
