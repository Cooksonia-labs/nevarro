import { Link } from 'react-router-dom';
import { Numeric } from '@nevarro/ui';
import { useCopy } from '../../lib/i18n/language';
import { SECTIONS_COPY } from './sections.copy';
import { OPEN_SOURCE_COPY } from './open-source.copy';
import { PAYWALL } from '../../lib/paywall';

/**
 * Long-form marketing sections for the landing page. Every statistic here is
 * real and cited — see `SOURCES` and the footnote markers. No invented
 * testimonials or user counts (Nevarro is pre-launch); the only sample figures
 * are in the clearly-labelled inbox preview on the hero.
 *
 * Prose for every supported language lives in `sections.copy.ts`; statistics
 * are identical across all of them. Every entry in `SOURCES` must be cited by
 * a `<Cite>` somewhere on the page — an uncited footnote is dead weight.
 * Sources last verified July 2026.
 */

const SOURCES = [
  {
    id: 'radicati',
    label:
      'The Radicati Group, “Email Statistics Report, 2024–2028,” December 2024 — average emails sent and received per business user per day.',
    href: 'https://www.radicati.com/?p=16400',
  },
  {
    id: 'storydoc',
    label:
      'Storydoc, “Newsletter Readers Explain How to Do Newsletters,” 2025 — survey of 1,173 U.S. respondents, weighted to match U.S. population demographics.',
    href: 'https://www.storydoc.com/blog/email-marketing-statistics',
  },
  {
    id: 'substack',
    label:
      'Backlinko, “Substack User and Revenue Statistics,” 2026. Data sourced from Substack Q1 2026 Transparency Report.',
    href: 'https://backlinko.com/substack-users',
  },
] as const;

function Cite({ source }: { source: (typeof SOURCES)[number]['id'] }) {
  const n = SOURCES.findIndex((s) => s.id === source) + 1;
  return (
    <sup>
      <a
        href={`#source-${source}`}
        aria-label={`Source ${n}`}
        className="ml-0.5 text-[0.65em] font-medium text-[color:var(--accent)] underline"
      >
        {n}
      </a>
    </sup>
  );
}

/** Bold key figure inside a stat paragraph. */
function Strong({ children }: { children: string }) {
  return <span className="font-medium text-[color:var(--n-900)]">{children}</span>;
}

/**
 * Slim "works with" bar — quiet social proof between the hero and the problem.
 * Reassures a reader that Nevarro handles whatever platform their newsletters run
 * on before asking them to care about cost. Bold platform names inherit the
 * muted colour on purpose, so the bar stays understated.
 */
export function SocialProofBar() {
  const t = useCopy(SECTIONS_COPY).social;
  return (
    <div className="border-y border-[color:var(--n-200)] bg-[color:var(--n-100)] py-3">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-center gap-x-8 gap-y-2 px-6 text-sm text-[color:var(--text-muted)]">
        {t.platforms.map((platform) => (
          <span key={platform}>
            {t.works} <strong>{platform}</strong>
          </span>
        ))}
      </div>
    </div>
  );
}

/** The problem, in real numbers: newsletters drowning in a work inbox. */
export function ProblemSection() {
  const t = useCopy(SECTIONS_COPY).problem;
  const sources = ['radicati', 'storydoc', 'storydoc'] as const;
  return (
    <section aria-labelledby="problem-heading" className="mx-auto max-w-5xl px-6 py-20 sm:py-24">
      <div className="mx-auto max-w-2xl text-center">
        <h2
          id="problem-heading"
          className="text-balance text-3xl font-semibold tracking-tight text-[color:var(--n-900)] sm:text-4xl"
        >
          {t.h2}
        </h2>
        <p className="mt-4 text-balance text-base text-[color:var(--text-muted)] sm:text-lg">
          {t.lead.a}
          <Strong>{t.lead.amount}</Strong>
          {t.lead.b}
          <Cite source="radicati" />
          {t.lead.guess}
          <Strong>{t.lead.guessAmount}</Strong>.
          <Cite source="storydoc" />
          {t.lead.tail}
        </p>
      </div>

      <ul className="mt-12 grid grid-cols-1 gap-4 sm:grid-cols-3">
        {t.stats.map((s, i) => (
          <li
            key={s.label}
            className="rounded-3xl border border-[color:var(--material-border)] bg-[color:var(--n-50)] p-7 text-center shadow-sm"
          >
            <Numeric
              as="div"
              variant="mono"
              className="text-4xl font-semibold tracking-tight text-[color:var(--n-900)] sm:text-5xl"
            >
              {s.value}
            </Numeric>
            <p className="mt-3 text-sm leading-relaxed text-[color:var(--text-muted)]">
              {s.label}
              <Cite source={sources[i]!} />
            </p>
          </li>
        ))}
      </ul>

      <p className="mx-auto mt-12 max-w-2xl text-balance text-center text-base text-[color:var(--text-muted)]">
        {t.substack.pre}
        <Strong>{t.substack.subs}</Strong>
        {t.substack.mid}
        <Strong>{t.substack.earn}</Strong>
        {t.substack.post}
        <Cite source="substack" />
        {t.substack.tail}
      </p>
    </section>
  );
}

/** Three honest steps — a real sequence, so the numbering carries meaning. */
export function HowItWorks() {
  const t = useCopy(SECTIONS_COPY).how;
  return (
    <section
      aria-labelledby="how-heading"
      className="border-y border-[color:var(--n-200)] bg-[color:var(--n-100)]"
    >
      <div className="mx-auto max-w-5xl px-6 py-20 sm:py-24">
        <h2
          id="how-heading"
          className="text-balance text-center text-3xl font-semibold tracking-tight text-[color:var(--n-900)] sm:text-4xl"
        >
          {t.h2}
        </h2>
        <ol className="mt-12 grid grid-cols-1 gap-6 sm:grid-cols-3">
          {t.steps.map((s, i) => (
            <li key={s.title} className="flex flex-col">
              <span
                aria-hidden
                className="flex h-10 w-10 items-center justify-center rounded-full bg-[color:var(--accent)] text-base font-semibold text-[color:var(--n-50)]"
              >
                {i + 1}
              </span>
              <h3 className="mt-4 text-lg font-semibold text-[color:var(--n-900)]">{s.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-[color:var(--text-muted)]">
                {s.body}
              </p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

/**
 * Discovery as the reason to stay: once the reading is in one place, Nevarro
 * keeps pointing at writing you would not have found.
 *
 * This slot used to be `CostIntelligence`, arguing cost-per-read and cancel
 * candidates. Removing only the two most paid-specific sentences would have left
 * the heading ("And you can see what the habit costs") over a hole and kept
 * `points[0]` — a worked example of a $40/month newsletter — which was the
 * strongest paid-subscription argument on the page. A headline change with the
 * section beneath it still arguing the old positioning is worse than no change,
 * so the whole block moved.
 *
 * The spend feature still exists in the app (CLAUDE.md pillar 2). It is no
 * longer the pitch. That divergence is deliberate.
 */
export function DiscoverSection() {
  const t = useCopy(SECTIONS_COPY).discover;
  return (
    <section aria-labelledby="discover-heading" className="mx-auto max-w-5xl px-6 py-20 sm:py-24">
      <div className="mx-auto max-w-2xl text-center">
        <h2
          id="discover-heading"
          className="text-balance text-3xl font-semibold tracking-tight text-[color:var(--n-900)] sm:text-4xl"
        >
          {t.h2}
        </h2>
        <p className="mt-4 text-balance text-base text-[color:var(--text-muted)] sm:text-lg">
          {t.sub}
        </p>
      </div>
      <div className="mt-12 grid grid-cols-1 gap-4 sm:grid-cols-3">
        {t.points.map((p) => (
          <div
            key={p.title}
            className="rounded-2xl border border-[color:var(--n-200)] bg-[color:var(--n-50)] p-6"
          >
            <h3 className="text-base font-semibold text-[color:var(--n-900)]">{p.title}</h3>
            <p className="mt-2 text-sm leading-relaxed text-[color:var(--text-muted)]">{p.body}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

/**
 * The FAQ entry that answers "what does it cost?" — the only one that quotes a
 * price, and the one the open-source answer overrides while `PAYWALL` is off. Pinned by `tests/pricing-i18n.test.tsx`
 * so a reordered FAQ can't silently leave a price on a free product.
 */
export const PRICING_FAQ_INDEX = 4;

/** Honest, plain-spoken answers. */
/**
 * The FAQ entries a reader actually sees, after the open-source swap.
 *
 * Exported because the FAQPage structured data is built from this exact
 * function. Marking up content that is not visible on the page is a
 * structured-data violation, and here it would be a specific and embarrassing
 * one: the entry this swaps quotes a monthly price that is wrong while there is
 * no paywall, so a JSON-LD block built from the raw copy would publish the price to
 * search engines while the page itself says everything is free.
 */
export function visibleFaqItems(
  items: Array<{ q: string; a: string }>,
  freeQ: string,
  freeA: string,
): Array<{ q: string; a: string }> {
  // One FAQ entry quotes the monthly price, in prose, in all 20 locales. With no
  // paywall that answer is simply wrong, so it's swapped for the free-and-open-
  // source one rather than dropped — "what does it cost?" is the first thing a
  // visitor asks, and removing the question reads as dodging it.
  return PAYWALL
    ? items
    : items.map((item, i) => (i === PRICING_FAQ_INDEX ? { ...item, q: freeQ, a: freeA } : item));
}

export function Faq() {
  const t = useCopy(SECTIONS_COPY).faq;
  const openSource = useCopy(OPEN_SOURCE_COPY);
  const items = visibleFaqItems(t.items, openSource.faqQ, openSource.faqA);
  return (
    <section
      aria-labelledby="faq-heading"
      className="border-y border-[color:var(--n-200)] bg-[color:var(--n-100)]"
    >
      <div className="mx-auto max-w-3xl px-6 py-20 sm:py-24">
        <h2
          id="faq-heading"
          className="text-balance text-center text-3xl font-semibold tracking-tight text-[color:var(--n-900)] sm:text-4xl"
        >
          {t.h2}
        </h2>
        <div className="mt-10 divide-y divide-[color:var(--n-200)]">
          {items.map((item) => (
            <details key={item.q} className="group py-4">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-base font-medium text-[color:var(--n-900)]">
                {item.q}
                <span
                  aria-hidden
                  className="text-[color:var(--text-muted)] transition-transform duration-200 ease-ios group-open:rotate-45"
                >
                  +
                </span>
              </summary>
              <p className="mt-3 text-sm leading-relaxed text-[color:var(--text-muted)]">
                {item.a}
              </p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

/** Closing call to action. */
export function FinalCta() {
  const t = useCopy(SECTIONS_COPY).cta;
  return (
    <section
      aria-labelledby="final-cta-heading"
      className="mx-auto max-w-5xl px-6 py-24 text-center"
    >
      <h2
        id="final-cta-heading"
        className="text-balance text-4xl font-semibold tracking-tight text-[color:var(--n-900)] sm:text-5xl"
      >
        {t.h2}
      </h2>
      <p className="mx-auto mt-4 max-w-xl text-balance text-base text-[color:var(--text-muted)] sm:text-lg">
        {t.sub}
      </p>
      <div className="mt-8 flex justify-center">
        <Link
          to="/signup"
          className="rounded-full bg-[color:var(--accent)] px-8 py-3.5 text-base font-medium text-[color:var(--n-50)] shadow-sm transition-opacity hover:opacity-95"
        >
          {t.button}
        </Link>
      </div>
      <p className="mt-4 text-sm text-[color:var(--text-muted)]">
        {t.quizPre}
        <Link to="/quiz" className="underline text-[color:var(--accent)]">
          {t.quizLink}
        </Link>
      </p>
    </section>
  );
}

/** Footnote citations for every statistic used above. */
export function Sources() {
  const t = useCopy(SECTIONS_COPY).sources;
  return (
    <section aria-label="Sources" className="border-t border-[color:var(--n-200)]">
      <ol className="mx-auto max-w-5xl list-none px-6 py-8 text-xs text-[color:var(--text-muted)]">
        {SOURCES.map((s, i) => (
          <li key={s.id} id={`source-${s.id}`} className="scroll-mt-20">
            <span className="font-medium text-[color:var(--n-700)]">{i + 1}.</span> {s.label}{' '}
            <a
              href={s.href}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[color:var(--accent)] underline"
            >
              {t.view}
            </a>
          </li>
        ))}
      </ol>
    </section>
  );
}
