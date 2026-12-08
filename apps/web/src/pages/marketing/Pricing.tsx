import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Numeric } from '@nevarro/ui';
import { PublicChrome } from '../../components/public/PublicChrome';
import { useCopy } from '../../lib/i18n/language';
import { CadenceToggle, PlanCards, type Cadence } from './PlanCards';
import { PRICING_COPY, PRICING_META, type PricingCopy } from './pricing.copy';
import { FEATURE_GRID, FEATURE_KEYS, type FeatureCell } from './pricing.data';
import { usePageMeta } from '../../lib/page-meta';
import { OPEN_SOURCE_COPY } from './open-source.copy';
import { PAYWALL, SOURCE_REPO_URL } from '../../lib/paywall';

export function PricingPage() {
  usePageMeta(PRICING_META, '/pricing');
  return PAYWALL ? <PlansPage /> : <FreePage />;
}

/**
 * `/pricing` while `PAYWALL` is off — the open-source default.
 *
 * Kept as a route rather than deleted: old links and search results land here,
 * and "what does it cost?" deserves a straight answer. That answer is "nothing,
 * and here is the source". The feature list reads the `paid` column of
 * `FEATURE_GRID`, because with no paywall that is what every account gets;
 * "coming soon" rows stay labelled as such rather than being sold as shipped.
 */
function FreePage() {
  const t = useCopy(PRICING_COPY);
  const os = useCopy(OPEN_SOURCE_COPY);
  return (
    <PublicChrome>
      <section className="mx-auto max-w-3xl px-6 pb-16 pt-12 sm:pt-16">
        <header className="text-center">
          <h1 className="text-balance text-3xl font-semibold tracking-tight sm:text-4xl">
            {os.pricingH1}
          </h1>
          <p className="mt-3 text-balance text-sm text-[color:var(--text-muted)] sm:text-base">
            {os.pricingSub}
          </p>
          <p className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <Link
              to="/signup"
              className="inline-block rounded-full bg-[color:var(--accent)] px-6 py-2.5 text-sm font-medium text-[color:var(--n-50)] shadow-sm transition-opacity hover:opacity-95"
            >
              {os.signupCta}
            </Link>
            <a
              href={SOURCE_REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="pricing-source-link"
              className="inline-block rounded-full border border-[color:var(--n-300)] px-6 py-2.5 text-sm font-medium text-[color:var(--n-900)] hover:bg-[color:var(--n-100)]"
            >
              {os.sourceCta}
            </a>
          </p>
        </header>

        <section
          aria-labelledby="included-heading"
          className="mt-12 overflow-hidden rounded-xl border border-[color:var(--n-200)] bg-[color:var(--n-50)]"
        >
          <h2
            id="included-heading"
            className="border-b border-[color:var(--n-200)] bg-[color:var(--n-100)] px-4 py-3 text-xs font-semibold uppercase tracking-wide text-[color:var(--text-muted)]"
          >
            {os.featuresH2}
          </h2>
          <ul data-testid="pricing-included-list">
            {FEATURE_KEYS.map((key) => (
              <li
                key={key}
                className="flex items-center justify-between gap-4 border-b border-[color:var(--n-200)] px-4 py-3 text-sm text-[color:var(--n-900)] last:border-b-0"
              >
                <span>{t.features[key]}</span>
                <CellContent value={FEATURE_GRID[key].paid} t={t} />
              </li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="self-host-heading" className="mt-12 text-center">
          <h2
            id="self-host-heading"
            className="text-balance text-2xl font-semibold tracking-tight text-[color:var(--n-900)]"
          >
            {os.selfHostH2}
          </h2>
          <p className="mx-auto mt-3 max-w-xl text-balance text-sm text-[color:var(--text-muted)] sm:text-base">
            {os.selfHostBody}
          </p>
        </section>
      </section>
    </PublicChrome>
  );
}

/**
 * `/pricing` with `PAYWALL` on: the dormant Free/Pro plan cards and matrix.
 * Unreachable in the open-source build; kept so a paid tier is a flag flip
 * plus a billing provider, not a rebuild.
 */
function PlansPage() {
  const [cadence, setCadence] = useState<Cadence>('annual');
  const t = useCopy(PRICING_COPY);
  return (
    <PublicChrome>
      <section className="mx-auto max-w-5xl px-6 pb-12 pt-12 sm:pt-16">
        <header className="text-center">
          <h1 className="text-balance text-3xl font-semibold tracking-tight sm:text-4xl">{t.h1}</h1>
          <p className="mt-3 text-balance text-sm text-[color:var(--text-muted)] sm:text-base">
            {t.sub}
          </p>
          <div className="mt-6">
            <CadenceToggle cadence={cadence} onChange={setCadence} t={t} />
          </div>
        </header>

        <div className="mt-10">
          <PlanCards cadence={cadence} t={t} />
        </div>

        <FeatureMatrix t={t} />
      </section>
    </PublicChrome>
  );
}

function FeatureMatrix({ t }: { t: PricingCopy }) {
  return (
    <section
      aria-labelledby="matrix-heading"
      className="mt-16 overflow-hidden rounded-xl border border-[color:var(--n-200)] bg-[color:var(--n-50)]"
    >
      <h2 id="matrix-heading" className="sr-only">
        {t.matrixHeading}
      </h2>
      {/*
        No `min-w` that exceeds a phone. At 390px the old 420px floor pushed the
        Pro column outside the scroll container, so the comparison table opened
        showing only the Free side — on the one page whose entire job is the
        comparison. Tighter cell padding below `sm` buys the third column back;
        the feature labels wrap, which is cheaper than hiding what Pro includes.
      */}
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b border-[color:var(--n-200)] bg-[color:var(--n-100)]">
              <th
                scope="col"
                className="px-3 py-3 text-left text-xs font-semibold uppercase tracking-wide sm:px-4 text-[color:var(--text-muted)]"
              >
                {t.feature}
              </th>
              {(['free', 'paid'] as const).map((id) => (
                <th
                  key={id}
                  scope="col"
                  className="px-3 py-3 text-center text-xs font-semibold uppercase tracking-wide sm:px-4 text-[color:var(--text-muted)]"
                >
                  {t.columns[id]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {FEATURE_KEYS.map((key) => (
              <tr key={key} className="border-b border-[color:var(--n-200)] last:border-b-0">
                <th
                  scope="row"
                  className="px-3 py-3 text-left text-sm font-normal sm:px-4 text-[color:var(--n-900)]"
                >
                  {t.features[key]}
                </th>
                <Cell value={FEATURE_GRID[key].free} t={t} />
                <Cell value={FEATURE_GRID[key].paid} t={t} />
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/**
 * One entitlement cell.
 *
 * Only the "not included" dash is hidden from assistive tech — it carries no
 * meaning a screen reader can use, and the row label already says which feature
 * this is. Every other state is real text or a labelled icon, so the matrix
 * reads correctly cell by cell.
 *
 * The text states use `--text-muted` rather than `--n-500`, which fails AA for
 * normal text (see `packages/ui/src/contrast.ts`).
 */
function Cell({ value, t }: { value: FeatureCell; t: PricingCopy }) {
  return (
    <td className="px-3 py-3 text-center align-middle sm:px-4">
      <CellContent value={value} t={t} />
    </td>
  );
}

function CellContent({ value, t }: { value: FeatureCell; t: PricingCopy }) {
  if (value === true) {
    return (
      <Check size={16} className="mx-auto text-[color:var(--success)]" aria-label={t.included} />
    );
  }
  if (value === false) {
    return (
      <span aria-hidden className="text-[color:var(--n-300)]">
        —
      </span>
    );
  }
  if (value === 'soon') {
    return <span className="text-xs text-[color:var(--text-muted)]">{t.comingSoon}</span>;
  }
  if (value === 'unlimited') {
    return <span className="text-xs text-[color:var(--text-muted)]">{t.unlimited}</span>;
  }
  return (
    <Numeric variant="tnum" className="text-sm text-[color:var(--n-900)]">
      {value}
    </Numeric>
  );
}
