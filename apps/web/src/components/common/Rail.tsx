import { useCallback, useEffect, useRef, useState } from 'react';
import { HomeIcons } from '@nevarro/ui';
import { motionEnabledNow } from '../../lib/delight/motion';

/**
 * The one horizontal card rail.
 *
 * Before this there were two hand-rolled scrollers — `UpNextQueue` and
 * `CreatorsRow` — copied from each other and already diverging (only one had an
 * edge fade, neither had snapping, buttons or list semantics). `CreatorsRow`'s
 * own comment called it: "there is no carousel primitive in the codebase and
 * this row does not justify inventing one". A third rail is what justifies it.
 *
 * What the caller keeps: its own `<section>` and card markup, and the heading
 * node itself. What this owns: the heading *row*, the scrollport, and every
 * behaviour that was inconsistent between the two.
 *
 * - **Discoverability.** Scrollbars are hidden (a deliberate look), which left a
 *   pointer user no signal the row scrolls at all. Prev/next buttons fade in on
 *   hover and on `focus-within`. They are strictly additive — trackpad, wheel
 *   and swipe are untouched — and they never appear when there is nothing to
 *   scroll. They sit in the heading row rather than floating over the track:
 *   overlaid, the disabled one landed as a dim disc on top of the first card's
 *   subject, which reads as a rendering fault rather than a control.
 * - **`aria-disabled`, not `disabled`, at the ends.** `disabled` drops a button
 *   out of the tab order, so a keyboard user can never land on it and discover
 *   it exists; `aria-disabled` keeps it focusable and announces the state.
 * - **`role="list"`.** Safari strips list semantics from a `<ul>` with
 *   `display: flex`, so the rows were reaching VoiceOver as anonymous groups
 *   with no item count. Both old rails had this bug.
 * - **Motion** goes through `motionEnabledNow()` like every other animation in
 *   the app, so smooth scrolling collapses to instant for `prefers-reduced-motion`
 *   *and* for the in-app "Reduce motion & effects" switch.
 */
export interface RailProps {
  /**
   * Names the rail for assistive tech and builds the button labels, e.g.
   * "Up next" → "Scroll Up next forward". Distinct per rail on purpose: reusing
   * one accessible name across controls with different effects is ambiguous.
   */
  label: string;
  /**
   * The caller's own heading node (an `<h2>`, usually). The Rail renders the
   * heading row itself so the arrows have somewhere to live that isn't on top
   * of a card, and so all three rails share one header shape.
   */
  heading?: React.ReactNode;
  /** `<li>` elements. Each should be `flex-none` with a fixed basis. */
  children: React.ReactNode;
  /**
   * Fade the trailing edge, so a half-visible last card reads as an invitation
   * rather than a layout bug. `CreatorsRow` shipped this; `UpNextQueue` didn't.
   */
  fade?: boolean;
  className?: string;
}

/** How much of the visible width one button press travels. */
const PAGE_FRACTION = 0.8;

export function Rail({ label, heading, children, fade = false, className }: RailProps) {
  const trackRef = useRef<HTMLUListElement>(null);
  const [atStart, setAtStart] = useState(true);
  const [atEnd, setAtEnd] = useState(true);

  /**
   * Read the scroll position straight off the element rather than tracking it in
   * state. `container-type: scroll-state` would do this in CSS with no JS at all,
   * but it is Chrome-only — this works everywhere.
   *
   * The 1px tolerance is not cosmetic: fractional device-pixel widths mean
   * `scrollLeft + clientWidth` frequently lands a hair short of `scrollWidth`,
   * which would leave the "next" button live forever at the true end.
   */
  const measure = useCallback(() => {
    const el = trackRef.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    setAtStart(el.scrollLeft <= 1);
    setAtEnd(el.scrollLeft >= max - 1);
  }, []);

  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    measure();
    el.addEventListener('scroll', measure, { passive: true });
    // Catches both viewport resizes and the track's own content changing —
    // a plain `window.resize` listener misses items arriving after a fetch.
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    for (const child of Array.from(el.children)) ro?.observe(child);
    return () => {
      el.removeEventListener('scroll', measure);
      ro?.disconnect();
    };
  }, [measure, children]);

  const page = useCallback((direction: 1 | -1) => {
    const el = trackRef.current;
    if (!el) return;
    el.scrollBy({
      left: direction * el.clientWidth * PAGE_FRACTION,
      behavior: motionEnabledNow() ? 'smooth' : 'auto',
    });
  }, []);

  // Nothing overflows: no buttons, no fade, nothing to announce.
  const scrollable = !(atStart && atEnd);

  return (
    <div data-rail={label} className={`group ${className ?? ''}`}>
      <div className="mb-4 flex items-center gap-2">
        {heading}
        {scrollable ? (
          // In the heading row, not floating over the cards. Overlaid arrows sat
          // on top of the first card's subject — a 40%-opacity disc smeared
          // across live text, which read as a rendering fault rather than a
          // control. Here they have their own space at every width.
          <div
            className={[
              'ml-auto hidden items-center gap-1 transition-opacity sm:flex',
              'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100',
            ].join(' ')}
          >
            <RailButton
              direction="backward"
              label={label}
              disabled={atStart}
              onClick={() => page(-1)}
            />
            <RailButton
              direction="forward"
              label={label}
              disabled={atEnd}
              onClick={() => page(1)}
            />
          </div>
        ) : null}
      </div>

      <div className="relative">
        <ul
          ref={trackRef}
          // `role="list"` restores what `display: flex` takes away in Safari.
          role="list"
          aria-label={label}
          onKeyDown={(e) => {
            // Home/End are the conventional jump-to-either-end for a scrollport.
            // Arrow keys are deliberately NOT bound: focus is on the cards, and
            // hijacking arrows there would fight the browser's own caret and
            // screen-reader navigation.
            if (e.key === 'Home' || e.key === 'End') {
              const el = trackRef.current;
              if (!el) return;
              el.scrollTo({
                left: e.key === 'Home' ? 0 : el.scrollWidth,
                behavior: motionEnabledNow() ? 'smooth' : 'auto',
              });
              e.preventDefault();
            }
          }}
          className={[
            'flex gap-3.5 overflow-x-auto pb-2',
            // Hidden scrollbar is the established look on both existing rails.
            '[scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden',
            // Cards land aligned instead of half-cut.
            'snap-x snap-mandatory',
            // Without this, tabbing to a card that is partly out of view scrolls it
            // flush to the edge and clips its focus ring.
            '[scroll-padding-inline:2px]',
            // A horizontal fling must not bubble into the browser's back gesture.
            '[overscroll-behavior-x:contain]',
          ].join(' ')}
        >
          {children}
        </ul>

        {fade && !atEnd ? (
          // Mixed in srgb from the canvas colour rather than fading to a bare
          // `transparent`, which interpolates through transparent-black and
          // smears grey over the cards in some browsers. (From CreatorsRow.)
          <div
            aria-hidden
            data-testid="rail-fade"
            className="pointer-events-none absolute inset-y-0 right-0 w-12"
            style={{
              background:
                'linear-gradient(to right, color-mix(in srgb, var(--n-50) 0%, transparent), var(--n-50))',
            }}
          />
        ) : null}
      </div>
    </div>
  );
}

function RailButton({
  direction,
  label,
  disabled,
  onClick,
}: {
  direction: 'forward' | 'backward';
  label: string;
  disabled: boolean;
  onClick: () => void;
}) {
  const forward = direction === 'forward';
  return (
    <button
      type="button"
      // Focusable even at the end — see the note on the component. The click is
      // guarded here instead.
      aria-disabled={disabled || undefined}
      onClick={() => {
        if (disabled) return;
        onClick();
      }}
      className={[
        'grid h-8 w-8 place-items-center rounded-full transition-colors',
        'border border-[color:var(--n-300)] bg-[color:var(--n-100)]',
        disabled
          ? // Dimmed rather than removed: still reachable, still announced.
            'cursor-default text-[color:var(--n-400)]'
          : 'text-[color:var(--n-900)] hover:border-[color:var(--accent)] hover:text-[color:var(--accent)]',
      ].join(' ')}
    >
      {/* One glyph, mirrored. `HomeIcons` is a governed list and a left chevron
          would have to earn its place by displacing something — it doesn't need
          to, because this is the same arrow pointing the other way. */}
      <HomeIcons.ChevronRight
        size={18}
        strokeWidth={2}
        aria-hidden
        className={forward ? '' : 'rotate-180'}
      />
      <span className="sr-only">
        Scroll {label} {forward ? 'forward' : 'backward'}
      </span>
    </button>
  );
}
