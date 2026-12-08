import { Link, useParams } from 'react-router-dom';
import { PublicChrome } from '../../components/public/PublicChrome';
import { NotFoundPage } from '../NotFound';
import { usePageMeta, type PageMeta } from '../../lib/page-meta';
import type { LocalizedCopy } from '../../lib/i18n/language';
import { directoryPath } from '../../lib/directory';
import { Breadcrumb } from '../../components/directory/DirectoryBits';
import {
  COMPARISONS,
  comparisonPath,
  pricingIsStale,
  PRICING_STALE_AFTER_DAYS,
  visibleRows,
  type Comparison,
} from './comparisons';

export function comparisonMeta(c: Comparison): LocalizedCopy<PageMeta> {
  return {
    en: {
      title: `${c.heading} — an honest comparison — Nevarro`,
      description: `How Nevarro and ${c.competitor} differ on price, platforms, getting newsletters in, and what they cost you — including where ${c.competitor} is the better choice. Checked ${c.checkedOn}.`,
    },
  };
}

export function ComparePage() {
  const { slug } = useParams<{ slug: string }>();
  const comparison = COMPARISONS.find((c) => c.slug === slug);
  if (!comparison) return <NotFoundPage />;
  return <CompareBody key={comparison.slug} comparison={comparison} />;
}

const WINNER_LABEL: Record<Comparison['rows'][number]['winner'], string> = {
  us: 'Nevarro',
  them: '',
  even: 'Comparable',
};

function CompareBody({ comparison: c }: { comparison: Comparison }) {
  usePageMeta(comparisonMeta(c), comparisonPath(c.slug));

  // Sampled once per render rather than per row, so a build straddling midnight
  // cannot show some priced rows and hide others.
  const now = Date.now();
  const pricingWithdrawn = pricingIsStale(c.checkedOn, now);
  const rows = visibleRows(c, now);

  return (
    <PublicChrome>
      <article className="mx-auto max-w-3xl px-6 pb-16 pt-10">
        <Breadcrumb trail={[{ label: 'Newsletters', to: directoryPath() }, { label: c.heading }]} />

        <h1 className="mt-4 text-3xl font-semibold tracking-tight sm:text-4xl">{c.heading}</h1>
        <p className="mt-3 text-lg text-[color:var(--text-muted)]">{c.intro}</p>

        {/* The date is rendered, not buried in a comment. Competitor pricing
            changes, and an undated comparison is one that quietly becomes false. */}
        <p className="mt-4 text-sm text-[color:var(--text-muted)]">
          Every {c.competitor} claim below was checked against their own pages on{' '}
          <strong>{c.checkedOn}</strong>. If something here is out of date or wrong, tell us and we
          will fix it — sources are listed at the bottom.
        </p>

        {/* A withdrawn price sends the reader somewhere authoritative. A price
            nobody has looked at since last year quietly tells them a wrong
            number and reads as confident while doing it. */}
        {pricingWithdrawn ? (
          <p className="mt-4 rounded-2xl border border-[color:var(--n-200)] p-4 text-sm">
            <strong>Pricing has been withheld from this page.</strong> These figures were last
            checked on {c.checkedOn}, more than {PRICING_STALE_AFTER_DAYS} days ago, and prices
            change often enough that we would rather show none than show stale ones. The feature
            comparison below is unaffected. For current pricing, check {c.competitor}&rsquo;s own
            site — the sources are listed at the bottom of this page.
          </p>
        ) : null}

        <div className="mt-8 overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <caption className="sr-only">
              Feature comparison between Nevarro and {c.competitor}
            </caption>
            <thead>
              <tr className="border-b border-[color:var(--n-300)]">
                <th scope="col" className="py-2 pr-4 text-left font-semibold">
                  &nbsp;
                </th>
                <th scope="col" className="py-2 pr-4 text-left font-semibold">
                  Nevarro
                </th>
                <th scope="col" className="py-2 text-left font-semibold">
                  {c.competitor}
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.label} className="border-b border-[color:var(--n-200)]">
                  <th scope="row" className="py-3 pr-4 text-left align-top font-medium">
                    {row.label}
                    {/* One interpolated string, not `{name} wins this`.
                        Adjacent JSX text nodes are separated by a `<!-- -->`
                        marker under renderToString, so the phrase never appears
                        contiguously in the served bytes — invisible to a reader,
                        but it means anything reading the HTML (including the
                        routing oracle) cannot find it. */}
                    <span className="mt-1 block text-xs font-normal text-[color:var(--text-muted)]">
                      {row.winner === 'them'
                        ? `${c.competitor} wins this`
                        : row.winner === 'us'
                          ? `${WINNER_LABEL.us} wins this`
                          : WINNER_LABEL.even}
                    </span>
                  </th>
                  <td className="py-3 pr-4 align-top">{row.nevarro}</td>
                  <td className="py-3 align-top">{row.them}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Driven off the visible rows, not every row: a withdrawn price row
            must not leave its note behind quoting the figure. */}
        {rows.some((r) => r.note) ? (
          <ul className="mt-4 space-y-1 text-sm text-[color:var(--text-muted)]">
            {rows
              .filter((r) => r.note)
              .map((r) => (
                <li key={r.label}>
                  <strong>{r.label}:</strong> {r.note}
                </li>
              ))}
          </ul>
        ) : null}

        <section className="mt-10 grid gap-4 sm:grid-cols-2">
          <div className="rounded-2xl border border-[color:var(--n-200)] p-4">
            <h2 className="text-base font-semibold">Pick Nevarro if…</h2>
            <p className="mt-2 text-sm">{c.verdictUs}</p>
          </div>
          {/* Rendered with the same weight as ours, not as a footnote. A
              comparison that buries the competitor's case is an advert. */}
          <div className="rounded-2xl border border-[color:var(--n-200)] p-4">
            <h2 className="text-base font-semibold">Pick {c.competitor} if…</h2>
            <p className="mt-2 text-sm">{c.verdictThem}</p>
          </div>
        </section>

        {c.droppedRows.length > 0 ? (
          <section className="mt-10">
            <h2 className="text-lg font-semibold">What we did not compare</h2>
            <p className="mt-1 text-sm text-[color:var(--text-muted)]">
              A row we cannot state accurately for both sides is not a row. These were left out
              rather than guessed:
            </p>
            <ul className="mt-3 space-y-2 text-sm">
              {c.droppedRows.map((d) => (
                <li key={d.label}>
                  <strong>{d.label}.</strong> {d.why}
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <section className="mt-10 text-sm">
          <h2 className="font-semibold">Sources</h2>
          <ul className="mt-2 space-y-1">
            {c.sources.map((s) => (
              <li key={s.url}>
                <a href={s.url} rel="nofollow noopener" target="_blank" className="underline">
                  {s.label}
                </a>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-[color:var(--text-muted)]">
            Work at {c.competitor} and think we have something wrong?{' '}
            <Link to="/publishers/request" className="underline">
              Tell us
            </Link>{' '}
            and we will correct it.
          </p>
        </section>

        <p className="mt-10 text-sm">
          <Link to={directoryPath()} className="underline">
            Browse the newsletter directory
          </Link>
          {' · '}
          {/* A page with a price row should link to our own pricing. It is also
              the only link to /pricing on the public site: the beta filters it
              out of the nav on purpose (PublicChrome), which left the page in
              the sitemap and reachable from nowhere. */}
          <Link to="/pricing" className="underline">
            Nevarro pricing
          </Link>
        </p>
      </article>
    </PublicChrome>
  );
}
