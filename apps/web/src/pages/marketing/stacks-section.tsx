import { Link } from 'react-router-dom';
import { HomeIcons } from '@nevarro/ui';
import { useCopy } from '../../lib/i18n/language';
import { STACKS_COPY } from './stacks-section.copy';

/**
 * Stacks on the landing page.
 *
 * Stacks shipped as a full feature — curate collections, grow them by subject,
 * share one as a public link, browse what other readers built — and was
 * promoted absolutely nowhere on the public site. It's also the only part of
 * the product that travels: a shared stack link is a page a non-user can open,
 * which makes it the one feature worth showing a visitor before signup.
 *
 * Translated into every language in `SUPPORTED_LANGS`, like the rest of the
 * landing. Two things are deliberately NOT translated:
 *
 *  - **"Stacks" itself.** It's the name of a surface in the app, and the app
 *    is English-only. Calling it "Piles" in French would send that reader
 *    hunting for a label that doesn't exist once they sign up.
 *  - **The mock's labels.** Same rule the feature-showcase mocks follow: they
 *    are decorative (`aria-hidden`) miniatures of the real — English — product
 *    UI, so translating them would depict a screen that doesn't exist. The
 *    prose beside the mock carries the meaning in the reader's language.
 *
 * All visuals are inline CSS/SVG on brand tokens — no image fetch, so the
 * Lighthouse perf gate stays green and light/dark both work.
 */

/** The feature's proper name — the same word the app's rail shows. */
const FEATURE_NAME = 'Stacks';

/** Decorative mock labels: a miniature of the English product UI, not copy. */
const MOCK = {
  title: 'Monday econ reads',
  meta: '5 newsletters · shared',
  rows: ['Money Stuff', 'Noahpinion', 'The Overshoot'],
  suggestLabel: 'Go deeper on economics',
  suggestRows: ['Odd Lots', 'Chartbook'],
  add: 'Add',
} as const;

/** Decorative miniature of the real stack surface — a shelf, then the
 *  same-subject suggestions that grow it. `aria-hidden`; the prose beside it
 *  carries the meaning. */
function StackMock() {
  return (
    <div
      aria-hidden
      className="rounded-2xl border border-[color:var(--n-200)] bg-[color:var(--n-100)] p-5 shadow-sm"
    >
      <div className="rounded-xl border border-[color:var(--n-200)] bg-[color:var(--n-50)] p-4">
        <div className="flex items-center gap-2.5">
          <span className="grid h-9 w-9 place-items-center rounded-lg bg-[color:var(--n-200)] text-[color:var(--n-700)]">
            <HomeIcons.Layers size={18} aria-hidden="true" />
          </span>
          <span className="min-w-0">
            <span className="block truncate text-sm font-semibold text-[color:var(--n-900)]">
              {MOCK.title}
            </span>
            <span className="block text-[11px] text-[color:var(--text-muted)]">{MOCK.meta}</span>
          </span>
        </div>
        <ul className="mt-3 flex flex-col gap-1.5">
          {MOCK.rows.map((name, i) => (
            <li key={name} className="flex items-center gap-2">
              <span
                className="h-6 w-6 shrink-0 rounded-full opacity-80"
                style={{ background: MOCK_TINTS[i % MOCK_TINTS.length] }}
              />
              <span className="truncate text-[11px] font-medium text-[color:var(--n-900)]">
                {name}
              </span>
            </li>
          ))}
        </ul>
      </div>

      <div className="mt-3 rounded-xl border border-dashed border-[color:var(--n-300)] bg-[color:var(--n-50)] p-4">
        <div className="text-[10px] font-bold uppercase tracking-wider text-[color:var(--text-muted)]">
          {MOCK.suggestLabel}
        </div>
        <ul className="mt-2 flex flex-col gap-1.5">
          {MOCK.suggestRows.map((name, i) => (
            <li
              key={name}
              className="flex items-center gap-2 rounded-lg border border-[color:var(--n-200)] px-2 py-1.5"
            >
              <span
                className="h-6 w-6 shrink-0 rounded-full opacity-80"
                style={{ background: MOCK_TINTS[(i + 1) % MOCK_TINTS.length] }}
              />
              <span className="flex-1 truncate text-[11px] font-medium text-[color:var(--n-900)]">
                {name}
              </span>
              <span className="rounded-md bg-[color:var(--accent)] px-2 py-0.5 text-[10px] font-semibold text-[color:var(--n-50)]">
                {MOCK.add}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

const MOCK_TINTS = ['var(--accent)', 'var(--success)', 'var(--spend)'];

/** Small beat glyphs — layers, compass, share. 1.5-stroke currentColor line art. */
const BEAT_ICONS = [
  // curate — stacked layers
  <>
    <path d="M12 3 3 8l9 5 9-5-9-5Z" />
    <path d="M3 13l9 5 9-5" />
  </>,
  // widen — compass
  <>
    <circle cx="12" cy="12" r="9" />
    <path d="m15.5 8.5-2 5.5-5.5 2 2-5.5 5.5-2Z" />
  </>,
  // share — share nodes
  <>
    <circle cx="18" cy="5" r="2.6" />
    <circle cx="6" cy="12" r="2.6" />
    <circle cx="18" cy="19" r="2.6" />
    <path d="m8.3 10.8 7.4-4.3M8.3 13.2l7.4 4.3" />
  </>,
] as const;

export function StacksSection() {
  const t = useCopy(STACKS_COPY);
  return (
    <section
      aria-labelledby="stacks-heading"
      className="border-y border-[color:var(--n-200)] bg-[color:var(--n-100)]"
    >
      <div className="mx-auto grid max-w-6xl items-center gap-12 px-6 py-20 sm:py-24 lg:grid-cols-2">
        <div>
          <div className="text-xs font-bold uppercase tracking-wider text-[color:var(--accent)]">
            {FEATURE_NAME}
          </div>
          <h2
            id="stacks-heading"
            className="mt-3 text-balance text-3xl font-semibold tracking-tight text-[color:var(--n-900)] sm:text-4xl"
          >
            {t.h2}
          </h2>
          <p className="mt-4 text-balance text-base text-[color:var(--text-muted)] sm:text-lg">
            {t.sub}
          </p>

          <ul className="mt-8 flex flex-col gap-6">
            {t.beats.map((beat, i) => (
              <li key={beat.title} className="flex gap-4">
                <span
                  aria-hidden
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl text-[color:var(--accent)]"
                  style={{ backgroundColor: 'color-mix(in srgb, var(--accent) 12%, transparent)' }}
                >
                  <svg
                    viewBox="0 0 24 24"
                    className="h-5 w-5"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    {BEAT_ICONS[i]}
                  </svg>
                </span>
                <span>
                  <h3 className="text-base font-semibold text-[color:var(--n-900)]">
                    {beat.title}
                  </h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-[color:var(--text-muted)]">
                    {beat.body}
                  </p>
                </span>
              </li>
            ))}
          </ul>

          <div className="mt-9">
            <Link
              to="/signup"
              className="inline-flex rounded-full bg-[color:var(--accent)] px-7 py-3 text-base font-medium text-[color:var(--n-50)] shadow-sm transition-opacity hover:opacity-95"
            >
              {t.cta}
            </Link>
          </div>
        </div>

        <StackMock />
      </div>
    </section>
  );
}
