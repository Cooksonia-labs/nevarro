import { useRef } from 'react';
import { Link } from 'react-router-dom';
import { byDomain } from '@nevarro/catalog';
import { HomeIcons } from '@nevarro/ui';
import type { DiscoverItem } from '../../lib/discover/merge';
import { publicationPath } from '../../lib/directory';
import { formatReaders } from '../../lib/discover/format';
import { priceLabel } from '../inbox/PaidNewsletterPortal';
import { NewsletterLogo } from '../inbox/NewsletterLogo';
import { NewsletterInfoCard } from '../inbox/NewsletterInfoCard';

/**
 * One newsletter, as a row you can act on.
 *
 * Lifted out of `NewsletterDiscover` when the assistant's Discover mode gained
 * real catalog results: the two surfaces answer the same question ("what could
 * I subscribe to?"), so they must offer the same card. A second lookalike would
 * drift — one would grow the paid badge or the popular flame and the other
 * wouldn't, and a reader would meet two different products.
 *
 * Renders an `<li>`; callers supply the `<ul>`.
 */
export interface DiscoverCardProps {
  item: DiscoverItem;
  pending: boolean;
  /** `origin` is the clicked button's screen centre — launches the fireworks there. */
  onSubscribe: (origin?: { x: number; y: number }) => void;
  onUnsubscribe: () => void;
}

/**
 * The newsletter's name, as a link to its page when we publish one.
 *
 * The name was dead text: the card's only outbound path was "Open signup ↗" to
 * the publisher's own site, and the only "tell me more" was a 320px hover panel.
 * `/newsletter/:slug` has existed the whole time — public, pre-rendered, in the
 * sitemap — and nothing in the authed app ever linked to it.
 *
 * **A link on the title, not a stretched full-card anchor.** `DirectoryBits`
 * uses `after:absolute after:inset-0` to make a whole card clickable, which
 * works there because those cards hold nothing else interactive. This one holds
 * Subscribe, Unsubscribe and "Open signup ↗", and the whole card is the hover
 * panel's trigger — an overlay anchor would fight all four.
 *
 * **Conditional, because not every discovered newsletter has a page.** Web-leg
 * results (live Substack / Brave) are not in `@nevarro/catalog` by construction,
 * and `byDomain` also declines to guess between publications that share a
 * domain. No page, no link — the name stays text and the signup link stays the
 * way out. A link to the wrong publication's page is worse than no link.
 */
function NewsletterName({ item }: { item: DiscoverItem }) {
  const publication = byDomain(item.domain, { signupUrl: item.signupUrl, name: item.name });
  if (!publication) {
    return <p className="truncate text-sm font-semibold text-[color:var(--n-900)]">{item.name}</p>;
  }
  return (
    <Link
      to={publicationPath(publication.slug)}
      data-testid={`discover-overview-${item.id}`}
      className="truncate text-sm font-semibold text-[color:var(--n-900)] hover:underline"
    >
      {item.name}
    </Link>
  );
}

/**
 * One card for every result, catalog or web. Catalog items show their richer
 * metadata (category pill, readership, popular flag); web items simply omit what they don't
 * have. Both subscribe in one click and link out to finish signup — so the list
 * reads as a single set of newsletters, not two sections.
 */
export function DiscoverCard({ item, pending, onSubscribe, onUnsubscribe }: DiscoverCardProps) {
  const hasReaders = (item.subscribers ?? 0) > 0;
  // Make paid newsletters obvious before the user clicks: show the cheapest
  // plan's price (e.g. "$15/mo"), falling back to "Paid" if a paid item has no
  // plan data. Free newsletters get no badge — paid stands out by contrast.
  const cheapestPlan = item.plans.length
    ? item.plans.reduce((lo, p) => (p.priceCents < lo.priceCents ? p : lo))
    : null;
  const paidLabel = cheapestPlan ? priceLabel(cheapestPlan) : 'Paid';
  // Hovering/tapping anywhere on the card opens the "about this newsletter"
  // panel; the panel anchors to this element.
  const cardRef = useRef<HTMLLIElement>(null);
  return (
    <li
      ref={cardRef}
      className="flex items-start justify-between gap-3 rounded-lg border border-[color:var(--n-200)] p-3"
    >
      <div className="flex min-w-0 gap-3">
        <NewsletterLogo domain={item.domain} name={item.name} />
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <NewsletterName item={item} />
            {item.hot ? (
              <span
                className="shrink-0 leading-none text-[color:var(--spend)]"
                title="Popular — read by a lot of people"
                aria-label="Popular newsletter"
                data-testid={`discover-hot-${item.id}`}
              >
                <HomeIcons.Flame size={14} aria-hidden="true" />
              </span>
            ) : null}
            {item.category ? (
              <span className="shrink-0 rounded-full bg-[color:var(--n-100)] px-2 py-0.5 text-xs text-[color:var(--text-muted)]">
                {item.category}
              </span>
            ) : null}
            <NewsletterInfoCard item={item} anchorRef={cardRef} />
          </div>
          {item.description ? (
            <p className="mt-1 line-clamp-2 text-xs text-[color:var(--text-muted)]">
              {item.description}
            </p>
          ) : null}
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[color:var(--text-muted)]">
            {item.author ? (
              <>
                <span className="font-medium text-[color:var(--n-700)]">by {item.author}</span>
                <span aria-hidden="true">·</span>
              </>
            ) : null}
            {hasReaders ? (
              <>
                <span className="font-medium text-[color:var(--n-700)]">
                  {formatReaders(item.subscribers ?? 0)} readers
                </span>
                <span aria-hidden="true">·</span>
              </>
            ) : null}
            {item.region ? (
              <>
                <span>{item.region}</span>
                <span aria-hidden="true">·</span>
              </>
            ) : null}
            <span className="text-[color:var(--text-muted)]">{item.domain}</span>
          </p>
        </div>
      </div>

      <div className="flex shrink-0 flex-col items-end gap-1">
        {item.paid ? (
          <span
            className="shrink-0 rounded-full border border-[color:var(--spend)]/[0.4] bg-[color:var(--spend)]/[0.12] px-2 py-0.5 text-xs font-semibold text-[color:var(--n-900)]"
            title="Paid newsletter — Nevarro never charges you"
            aria-label={cheapestPlan ? `Paid newsletter, from ${paidLabel}` : 'Paid newsletter'}
            data-testid={`discover-paid-${item.id}`}
          >
            {paidLabel}
          </span>
        ) : null}
        {item.subscribed ? (
          <button
            type="button"
            onClick={onUnsubscribe}
            disabled={pending}
            data-testid={`discover-unsubscribe-${item.id}`}
            className="inline-flex items-center gap-1.5 rounded-md border border-[color:var(--n-300)] px-3 py-1.5 text-sm font-medium text-[color:var(--n-700)] hover:bg-[color:var(--n-100)] disabled:opacity-50"
          >
            <HomeIcons.Check size={15} aria-hidden="true" />
            Subscribed
          </button>
        ) : (
          <button
            type="button"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              onSubscribe({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
            }}
            disabled={pending}
            data-testid={`discover-subscribe-${item.id}`}
            className="rounded-md bg-[color:var(--accent)] px-3 py-1.5 text-sm font-medium text-[color:var(--n-50)] hover:opacity-90 disabled:opacity-50"
          >
            Subscribe
          </button>
        )}
        {/* To actually start receiving issues, finish signup on the provider. */}
        <a
          href={item.signupUrl}
          target="_blank"
          rel="noreferrer"
          data-testid={`discover-signup-${item.id}`}
          className="text-xs text-[color:var(--accent)] hover:underline"
        >
          Open signup ↗
        </a>
      </div>
    </li>
  );
}
