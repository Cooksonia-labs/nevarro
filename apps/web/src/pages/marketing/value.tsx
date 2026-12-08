import { Link } from 'react-router-dom';
import { useCopy } from '../../lib/i18n/language';
import { VALUE_COPY, type Mark } from './value.copy';

/**
 * Value-add marketing sections for the landing page: why you need Nevarro
 * (vs. the status quo), who it's for, and how your data is handled. Every
 * claim here is grounded in the real product — no invented testimonials or
 * user counts (Nevarro is pre-launch). All visuals are inline SVG/CSS (no
 * image fetch) so the Lighthouse perf gate stays green, and every colour is
 * a token CSS var so light/dark both work.
 *
 * Copy — translated into all 20 supported languages — lives in
 * `value.copy.ts`, the same split `sections.tsx` / `sections.copy.ts` uses:
 * twenty dictionaries dwarf the components that render them.
 */

/** A comparison cell: accent check for Nevarro, muted dash/cross for the status quo. */
function CompareMark({
  value,
  labels,
}: {
  value: Mark;
  labels: { yes: string; limited: string; no: string };
}) {
  if (value === true) {
    return (
      <span className="inline-flex items-center justify-center">
        <svg viewBox="0 0 20 20" className="h-5 w-5 text-[color:var(--accent)]" aria-hidden>
          <path
            d="M4 10.5l4 4 8-9"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        <span className="sr-only">{labels.yes}</span>
      </span>
    );
  }
  if (value === 'partial') {
    return (
      <span className="inline-flex items-center justify-center">
        <svg viewBox="0 0 20 20" className="h-4 w-4 text-[color:var(--text-muted)]" aria-hidden>
          <path
            d="M4 10h12"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </svg>
        <span className="sr-only">{labels.limited}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center justify-center">
      <svg viewBox="0 0 20 20" className="h-4 w-4 text-[color:var(--n-400)]" aria-hidden>
        <path
          d="M5.5 5.5l9 9M14.5 5.5l-9 9"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
        />
      </svg>
      <span className="sr-only">{labels.no}</span>
    </span>
  );
}

/** Nevarro vs. the status quo — the "why you need it", grounded and credible. */
export function ComparisonSection() {
  const t = useCopy(VALUE_COPY).compare;
  const labels = { yes: t.yes, limited: t.limited, no: t.no };
  return (
    <section aria-labelledby="compare-heading" className="mx-auto max-w-5xl px-6 py-20 sm:py-24">
      <div className="mx-auto max-w-2xl text-center">
        <h2
          id="compare-heading"
          className="text-balance text-3xl font-semibold tracking-tight text-[color:var(--n-900)] sm:text-4xl"
        >
          {t.h2}
        </h2>
        <p className="mt-4 text-balance text-base text-[color:var(--text-muted)] sm:text-lg">
          {t.sub}
        </p>
      </div>

      <div className="mx-auto mt-12 max-w-3xl overflow-hidden rounded-3xl border border-[color:var(--material-border)] bg-[color:var(--n-50)] shadow-sm">
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="border-b border-[color:var(--n-200)]">
              <td className="px-4 py-4 sm:px-6" />
              <th
                scope="col"
                className="w-24 px-2 py-4 text-center text-xs font-medium text-[color:var(--text-muted)] sm:w-32 sm:text-sm"
              >
                {t.colStatusQuo}
              </th>
              <th
                scope="col"
                className="w-24 border-l border-[color:var(--n-200)] bg-[color:var(--n-100)] px-2 py-4 text-center text-xs font-semibold text-[color:var(--accent)] sm:w-32 sm:text-sm"
              >
                {t.colNevarro}
              </th>
            </tr>
          </thead>
          <tbody>
            {t.rows.map((row, i) => (
              <tr
                key={row.label}
                className={i < t.rows.length - 1 ? 'border-b border-[color:var(--n-200)]' : ''}
              >
                <th
                  scope="row"
                  className="px-4 py-3.5 text-sm font-normal text-[color:var(--n-900)] sm:px-6 sm:text-base"
                >
                  {row.label}
                </th>
                <td className="px-2 py-3.5 text-center align-middle">
                  <CompareMark value={row.statusQuo} labels={labels} />
                </td>
                <td className="border-l border-[color:var(--n-200)] bg-[color:var(--n-100)] px-2 py-3.5 text-center align-middle">
                  <CompareMark value={row.nevarro} labels={labels} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="mt-10 flex justify-center">
        <Link
          to="/signup"
          className="rounded-full bg-[color:var(--accent)] px-7 py-3 text-base font-medium text-[color:var(--n-50)] shadow-sm transition-opacity hover:opacity-95"
        >
          {t.cta}
        </Link>
      </div>
    </section>
  );
}

/** Small inline persona glyphs — decorative, 1.5-stroke currentColor line art. */
const PERSONA_ICONS = [
  // over-subscriber — stacked layers
  <>
    <path d="M12 3 3 8l9 5 9-5-9-5Z" />
    <path d="M3 13l9 5 9-5" />
    <path d="M3 10.5 12 15.5l9-5" />
  </>,
  // budget-watcher — wallet
  <>
    <path d="M3 7.5A1.5 1.5 0 0 1 4.5 6H17v3" />
    <rect x="3" y="6.5" width="18" height="12.5" rx="2.2" />
    <circle cx="16.5" cy="12.75" r="1.4" />
  </>,
  // deep reader — open book
  <>
    <path d="M12 6.5C10 5.1 7.4 4.4 4.8 4.4v12.4c2.6 0 5.2.7 7.2 2.1 2-1.4 4.6-2.1 7.2-2.1V4.4c-2.6 0-5.2.7-7.2 2.1Z" />
    <path d="M12 6.5v12.4" />
  </>,
  // teams & families — two people
  <>
    <circle cx="9" cy="8" r="3.1" />
    <path d="M3.6 19a5.4 5.4 0 0 1 10.8 0" />
    <path d="M16 5.3a3.1 3.1 0 0 1 0 5.4" />
    <path d="M16.8 13.4A5.4 5.4 0 0 1 20.4 19" />
  </>,
] as const;

/** Who it's for — persona cards so a visitor self-identifies and sees the fit. */
export function WhoItsFor() {
  const t = useCopy(VALUE_COPY).who;
  return (
    <section
      aria-labelledby="who-heading"
      className="border-y border-[color:var(--n-200)] bg-[color:var(--n-100)]"
    >
      <div className="mx-auto max-w-5xl px-6 py-20 sm:py-24">
        <div className="mx-auto max-w-2xl text-center">
          <h2
            id="who-heading"
            className="text-balance text-3xl font-semibold tracking-tight text-[color:var(--n-900)] sm:text-4xl"
          >
            {t.h2}
          </h2>
          <p className="mt-4 text-balance text-base text-[color:var(--text-muted)] sm:text-lg">
            {t.sub}
          </p>
        </div>
        <ul className="mt-12 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {t.personas.map((p, i) => (
            <li
              key={p.title}
              className="flex flex-col rounded-3xl border border-[color:var(--material-border)] bg-[color:var(--n-50)] p-6 shadow-sm"
            >
              <span
                aria-hidden
                className="flex h-11 w-11 items-center justify-center rounded-2xl text-[color:var(--accent)]"
                style={{ backgroundColor: 'color-mix(in srgb, var(--accent) 12%, transparent)' }}
              >
                <svg
                  viewBox="0 0 24 24"
                  className="h-6 w-6"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  {PERSONA_ICONS[i]}
                </svg>
              </span>
              <h3 className="mt-4 text-base font-semibold text-[color:var(--n-900)]">{p.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-[color:var(--text-muted)]">
                {p.body}
              </p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/** Trust glyphs — shield-check, upload/export, eye-off. */
const TRUST_ICONS = [
  // never read your email — shield with check
  <>
    <path d="M12 3 19 6v5c0 4.5-3 7.7-7 9-4-1.3-7-4.5-7-9V6l7-3Z" />
    <path d="M9.2 12l1.9 1.9 3.7-3.9" />
  </>,
  // data is yours — export / upload out of a tray
  <>
    <path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" />
    <path d="M12 3.5v11" />
    <path d="M8 7.5l4-4 4 4" />
  </>,
  // no ads / not watched — eye off
  <>
    <path d="M3 3l18 18" />
    <path d="M10.6 5.2A9.7 9.7 0 0 1 12 5.1c5 0 9 3.9 10 6.9a12.7 12.7 0 0 1-2.3 3.2" />
    <path d="M6.3 6.4A12.7 12.7 0 0 0 2 12c1 3 5 6.9 10 6.9a9.6 9.6 0 0 0 3.7-.7" />
  </>,
] as const;

/** Trust & privacy — turn the FAQ line into a confidence-builder. */
export function TrustPrivacy() {
  const t = useCopy(VALUE_COPY).trust;
  return (
    <section aria-labelledby="trust-heading" className="mx-auto max-w-5xl px-6 py-20 sm:py-24">
      <div className="mx-auto max-w-2xl text-center">
        <h2
          id="trust-heading"
          className="text-balance text-3xl font-semibold tracking-tight text-[color:var(--n-900)] sm:text-4xl"
        >
          {t.h2}
        </h2>
        <p className="mt-4 text-balance text-base text-[color:var(--text-muted)] sm:text-lg">
          {t.sub}
        </p>
      </div>
      <div className="mt-12 grid grid-cols-1 gap-4 sm:grid-cols-3">
        {t.points.map((p, i) => (
          <div
            key={p.title}
            className="rounded-2xl border border-[color:var(--n-200)] bg-[color:var(--n-50)] p-6"
          >
            <span
              aria-hidden
              className="flex h-11 w-11 items-center justify-center rounded-2xl text-[color:var(--accent)]"
              style={{ backgroundColor: 'color-mix(in srgb, var(--accent) 12%, transparent)' }}
            >
              <svg
                viewBox="0 0 24 24"
                className="h-6 w-6"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                {TRUST_ICONS[i]}
              </svg>
            </span>
            <h3 className="mt-4 text-base font-semibold text-[color:var(--n-900)]">{p.title}</h3>
            <p className="mt-2 text-sm leading-relaxed text-[color:var(--text-muted)]">{p.body}</p>
          </div>
        ))}
      </div>
      <p className="mt-8 text-center text-sm text-[color:var(--text-muted)]">
        {t.footPre}
        <Link to="/privacy" className="text-[color:var(--accent)] underline">
          {t.footLink}
        </Link>
      </p>
    </section>
  );
}
