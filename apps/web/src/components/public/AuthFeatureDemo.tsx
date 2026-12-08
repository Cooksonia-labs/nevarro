import { useEffect, useState } from 'react';
import { HomeIcons } from '@nevarro/ui';
import { useMotionEnabled } from '../../lib/delight/motion';
import { avatarColors, senderInitials } from '../../lib/inbox/avatar';
import { formatReaders } from '../../lib/discover/format';
import { useCopy } from '../../lib/i18n/language';
import { AUTH_DEMO_COPY } from './auth-demo.copy';

/**
 * The auth panel's self-driving product demo.
 *
 * Replaces the rotating brand stat tiles that used to sit here. Those sold
 * *claims* ("$84.97 avg monthly spend") to someone one field away from using
 * the product; this shows two real, shipped surfaces actually working —
 * Stacks building a shelf, then Discover searching the catalog and
 * subscribing.
 *
 * Three rules it inherits from the landing mocks (`stacks-section.tsx`,
 * `feature-showcase.tsx`, `StacksIntro.tsx`), all of them load-bearing:
 *
 *  1. **Inline CSS on brand tokens — no image fetch.** `/login` carries a
 *     Lighthouse perf budget and renders with no API; a real `NewsletterLogo`
 *     would proxy favicons over the network. Newsletters are tinted monograms
 *     drawn from the same `avatarColors` palette the real UI uses, so they are
 *     AA-safe in both themes by construction.
 *  2. **The miniature is `aria-hidden`.** It is decoration; the translated
 *     prose above it carries the meaning. A looping animation must never reach
 *     a screen reader, so there is no `aria-live` here either.
 *  3. **Mock labels stay English.** They depict the real product UI.
 *
 * It is scripted, not network-live. The landing's `try-search.tsx` is a
 * genuinely live search and stays that way; an auth screen must never show a
 * spinner or an error behind a login form, and the visual suite loads this page
 * with `waitUntil: 'networkidle'`.
 */

/**
 * Beats per act, in milliseconds. Index N is how long step N is held.
 * Exported so the test drives the real schedule instead of a copy that drifts.
 */
export const STACKS_STEP_MS = [900, 620, 620, 1500, 1700, 2600] as const;
export const DISCOVER_STEP_MS = [700, 95, 95, 95, 95, 95, 95, 95, 620, 1900, 2600] as const;

/** Typed into the Discover search field, one character per step. */
const DISCOVER_QUERY = 'climate';

interface Act {
  key: 'stacks' | 'discover';
  stepCount: number;
  stepMs: readonly number[];
}

const ACTS: readonly Act[] = [
  { key: 'stacks', stepCount: STACKS_STEP_MS.length, stepMs: STACKS_STEP_MS },
  { key: 'discover', stepCount: DISCOVER_STEP_MS.length, stepMs: DISCOVER_STEP_MS },
];

interface Frame {
  act: number;
  step: number;
}

/** The frame shown when motion is off — act 0, fully built. Pinning the *first*
 *  frame would freeze a half-drawn shelf into every screenshot. */
const STILL_FRAME: Frame = { act: 0, step: ACTS[0]!.stepCount - 1 };

export function AuthFeatureDemo() {
  const t = useCopy(AUTH_DEMO_COPY);
  // OS `prefers-reduced-motion` OR the in-app "Reduce motion & effects" switch.
  const motionEnabled = useMotionEnabled();
  const [frame, setFrame] = useState<Frame>({ act: 0, step: 0 });

  useEffect(() => {
    if (!motionEnabled) return; // no timer at all — the still frame is static
    const act = ACTS[frame.act]!;
    const id = window.setTimeout(() => {
      setFrame((f) => {
        const current = ACTS[f.act]!;
        if (f.step + 1 < current.stepCount) return { act: f.act, step: f.step + 1 };
        return { act: (f.act + 1) % ACTS.length, step: 0 };
      });
    }, act.stepMs[frame.step] ?? 1200);
    return () => window.clearTimeout(id);
  }, [motionEnabled, frame]);

  const shown = motionEnabled ? frame : STILL_FRAME;
  const act = ACTS[shown.act]!;
  const copy = act.key === 'stacks' ? t.stacks : t.discover;

  return (
    <div className="flex max-w-md flex-col gap-5" data-testid="auth-feature-demo">
      <div>
        <div
          className="text-xs font-bold uppercase tracking-wider text-[color:var(--accent)]"
          data-testid="auth-demo-eyebrow"
        >
          {copy.eyebrow}
        </div>
        <p className="mt-2 text-balance text-base leading-relaxed text-[color:var(--n-700)]">
          {copy.line}
        </p>
      </div>

      {/* Decorative miniature of the English product UI. */}
      <div aria-hidden data-testid="auth-demo-mock">
        {act.key === 'stacks' ? (
          <StacksMock step={shown.step} />
        ) : (
          <DiscoverMock step={shown.step} />
        )}
      </div>

      <ActIndicators active={shown.act} />
    </div>
  );
}

/** Which act is playing. `aria-hidden` — it tracks decoration. */
function ActIndicators({ active }: { active: number }) {
  return (
    <div aria-hidden data-testid="auth-demo-acts" className="flex items-center gap-1.5">
      {ACTS.map((a, i) => (
        <span
          key={a.key}
          className={
            'h-1.5 w-6 rounded-full transition-colors duration-200 ' +
            (i === active ? 'bg-[color:var(--accent)]' : 'bg-[color:var(--n-200)]')
          }
        />
      ))}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Shared bits                                                               */
/* -------------------------------------------------------------------------- */

/** A newsletter's mark: initials on a deterministic tint. Same palette as the
 *  real `CreatorAvatar` / `NewsletterLogo` fallback, so the two agree. */
function Monogram({ name, size = 24 }: { name: string; size?: number }) {
  const { bg, fg } = avatarColors(name);
  return (
    <span
      className="grid shrink-0 place-items-center rounded-full font-semibold"
      style={{
        width: size,
        height: size,
        backgroundColor: bg,
        color: fg,
        fontSize: Math.round(size * 0.38),
      }}
    >
      {senderInitials(name)}
    </span>
  );
}

/** Rows slide up and fade in as the script reveals them. */
function revealClass(visible: boolean): string {
  return (
    'transition-all duration-200 ease-ios ' +
    (visible ? 'translate-y-0 opacity-100' : 'pointer-events-none translate-y-1 opacity-0')
  );
}

/* -------------------------------------------------------------------------- */
/*  Act 1 — Stacks                                                            */
/* -------------------------------------------------------------------------- */

const STACK_TITLE = 'Monday econ reads';
const STACK_ROWS = ['Money Stuff', 'Noahpinion', 'The Overshoot'] as const;
const STACK_SUGGESTIONS = ['Odd Lots', 'Chartbook'] as const;
const SUGGEST_LABEL = 'Go deeper on economics';

/**
 * Steps: 0 empty shelf · 1-3 rows arrive · 4 suggestions appear ·
 * 5 the first suggestion is added (count ticks to 4).
 */
function StacksMock({ step }: { step: number }) {
  const added = step >= 5;
  const rowsShown = added ? 3 : Math.min(step, 3);
  const showSuggestions = step >= 4;
  const count = added ? 4 : rowsShown;

  return (
    <div className="rounded-2xl border border-[color:var(--n-200)] bg-[color:var(--n-50)] p-4 shadow-sm">
      <div className="flex items-center gap-2.5">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[color:var(--n-200)] text-[color:var(--n-700)]">
          <HomeIcons.Layers size={18} aria-hidden="true" />
        </span>
        <span className="min-w-0">
          <span className="block truncate text-sm font-semibold text-[color:var(--n-900)]">
            {STACK_TITLE}
          </span>
          <span className="block text-[11px] text-[color:var(--text-muted)]">
            {count} {count === 1 ? 'newsletter' : 'newsletters'}
          </span>
        </span>
      </div>

      {/* Fixed height so the card doesn't resize as rows arrive — a jumping
          panel beside a login form reads as a layout bug. */}
      <ul className="mt-3 flex h-[104px] flex-col gap-1.5">
        {STACK_ROWS.map((name, i) => (
          <li key={name} className={'flex items-center gap-2 ' + revealClass(i < rowsShown)}>
            <Monogram name={name} size={22} />
            <span className="truncate text-[11px] font-medium text-[color:var(--n-900)]">
              {name}
            </span>
          </li>
        ))}
        <li
          className={
            'flex items-center gap-2 rounded-lg bg-[color:var(--n-100)] px-1.5 py-1 ' +
            revealClass(added)
          }
        >
          <Monogram name={STACK_SUGGESTIONS[0]} size={22} />
          <span className="flex-1 truncate text-[11px] font-medium text-[color:var(--n-900)]">
            {STACK_SUGGESTIONS[0]}
          </span>
          <span className="text-[10px] font-semibold text-[color:var(--success)]">Added</span>
        </li>
      </ul>

      <div
        className={
          'mt-3 rounded-xl border border-dashed border-[color:var(--n-300)] p-3 ' +
          revealClass(showSuggestions)
        }
      >
        <div className="text-[10px] font-bold uppercase tracking-wider text-[color:var(--text-muted)]">
          {SUGGEST_LABEL}
        </div>
        {/* Fixed height: the added suggestion leaves the pool (it is in the
            shelf now), and the block must not resize when it goes. */}
        <ul className="mt-2 flex h-[68px] flex-col gap-1.5">
          {STACK_SUGGESTIONS.map((name, i) => (
            <li
              key={name}
              // The vacated row sorts to the bottom so the survivor rises to
              // the top — a hole in the middle of the list reads as a
              // rendering fault rather than "this one moved to the shelf".
              style={{ order: added && i === 0 ? 1 : 0 }}
              className={
                'flex items-center gap-2 rounded-lg border border-[color:var(--n-200)] px-2 py-1.5 ' +
                // Once added it lives in the shelf above — showing it in both
                // places at once reads as a duplicate, not a move.
                revealClass(!(added && i === 0))
              }
            >
              <Monogram name={name} size={20} />
              <span className="flex-1 truncate text-[11px] font-medium text-[color:var(--n-900)]">
                {name}
              </span>
              <span className="rounded-md bg-[color:var(--accent)] px-2 py-0.5 text-[10px] font-semibold text-[color:var(--n-50)]">
                Add
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Act 2 — Discover                                                          */
/* -------------------------------------------------------------------------- */

interface DemoResult {
  name: string;
  category: string;
  readers: number;
  hot?: boolean;
  price?: string;
}

const DISCOVER_RESULTS: readonly DemoResult[] = [
  { name: 'Heated', category: 'Climate', readers: 84_000, hot: true },
  { name: 'Volts', category: 'Energy', readers: 41_000, price: '$8/mo' },
  { name: 'The Crucial Years', category: 'Climate', readers: 22_000 },
];

const TYPING_END = DISCOVER_QUERY.length; // step index at which typing completes
const LOADING_STEP = TYPING_END + 1;
const RESULTS_STEP = TYPING_END + 2;
const SUBSCRIBED_STEP = TYPING_END + 3;

/**
 * Steps: 0-7 the query types itself · 8 skeletons · 9 results arrive ·
 * 10 the top result is subscribed.
 */
function DiscoverMock({ step }: { step: number }) {
  const typed = DISCOVER_QUERY.slice(0, Math.min(step, TYPING_END));
  const loading = step === LOADING_STEP;
  const showResults = step >= RESULTS_STEP;
  const subscribed = step >= SUBSCRIBED_STEP;

  return (
    <div className="rounded-2xl border border-[color:var(--n-200)] bg-[color:var(--n-50)] p-4 shadow-sm">
      {/* The real search field from the Discover surface, in miniature. */}
      <div className="relative">
        <HomeIcons.Search
          size={14}
          aria-hidden="true"
          className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[color:var(--text-muted)]"
        />
        <div className="flex h-9 w-full items-center rounded-full border border-[color:var(--accent)] bg-[color:var(--n-100)] pl-9 pr-4 text-xs">
          <span className="text-[color:var(--n-900)]">{typed}</span>
          {step <= TYPING_END ? (
            <span className="ml-px inline-block h-3.5 w-px animate-caret-blink bg-[color:var(--accent)]" />
          ) : null}
          {typed === '' ? (
            <span className="text-[color:var(--text-muted)]">Search every newsletter…</span>
          ) : null}
        </div>
      </div>

      {/* Fixed height so the swap from skeletons to results doesn't reflow. */}
      <div className="mt-3 h-[150px]">
        {loading ? (
          <ul className="flex flex-col gap-2">
            {DISCOVER_RESULTS.map((r) => (
              <li
                key={r.name}
                className="h-[46px] animate-pulse rounded-lg border border-[color:var(--n-200)] bg-[color:var(--n-100)]"
              />
            ))}
          </ul>
        ) : (
          <ul className="flex flex-col gap-2">
            {DISCOVER_RESULTS.map((r, i) => (
              <li
                key={r.name}
                className={
                  'flex items-center gap-2 rounded-lg border border-[color:var(--n-200)] px-2 py-1.5 ' +
                  revealClass(showResults)
                }
                style={{ transitionDelay: showResults ? `${i * 70}ms` : '0ms' }}
              >
                <Monogram name={r.name} size={22} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5">
                    <span className="truncate text-[11px] font-semibold text-[color:var(--n-900)]">
                      {r.name}
                    </span>
                    {r.hot ? (
                      <HomeIcons.Flame
                        size={11}
                        aria-hidden="true"
                        className="shrink-0 text-[color:var(--spend)]"
                      />
                    ) : null}
                  </span>
                  <span className="block truncate text-[10px] text-[color:var(--text-muted)]">
                    {r.category} · {formatReaders(r.readers)} readers
                  </span>
                </span>
                {r.price ? (
                  <span className="shrink-0 rounded-full border border-[color:var(--spend)]/[0.4] bg-[color:var(--spend)]/[0.12] px-1.5 py-0.5 text-[10px] font-semibold text-[color:var(--n-900)]">
                    {r.price}
                  </span>
                ) : null}
                {i === 0 && subscribed ? (
                  <span className="flex shrink-0 items-center gap-1 rounded-md border border-[color:var(--n-300)] px-2 py-1 text-[10px] font-semibold text-[color:var(--n-700)]">
                    <HomeIcons.Check size={11} aria-hidden="true" />
                    Subscribed
                  </span>
                ) : (
                  <span className="shrink-0 rounded-md bg-[color:var(--accent)] px-2 py-1 text-[10px] font-semibold text-[color:var(--n-50)]">
                    Subscribe
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
