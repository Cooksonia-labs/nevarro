import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { EntitySearchResult, EntityPublicationBrief } from '@nevarro/api-client';
import { useEntitySearch } from '@nevarro/hooks';
import { SEARCH_BASE } from '../../lib/config';
import { formatReaders } from '../../lib/discover/format';
import type { DiscoverItem } from '../../lib/discover/merge';
import { Rail } from '../common/Rail';
import { creatorPath } from '../../lib/directory';
import { NewsletterLogo } from './NewsletterLogo';

/**
 * Entity-first discovery results: the creators and publications a query
 * resolves to, above the plain newsletter list.
 *
 * Two things changed here at once, because they were one defect.
 *
 * **It was a vertical wall.** Full-width `p-5` cards carrying a bio, socials, a
 * newsletter chip list and four recent posts. Three results pushed the actual
 * subscribable list off screen. Now two horizontal rails of compact cards, so
 * the section costs one row of height regardless of how many entities match.
 *
 * **A publication could not be subscribed to.** There was no subscribe control
 * anywhere on these cards; the only clickable publication was a chip inside a
 * creator card that opened the publisher's signup page in a new tab with
 * nothing supplied — no alias, no `Subscription` row, no server call. That is
 * the failure `followups/new-user-content-path.md` documents (the reader types
 * their personal inbox and the edition never reaches Nevarro), except worse,
 * because not even a row existed first. Every publication now subscribes
 * through the same provisioned path the list below uses.
 *
 * Subscribe is **not reimplemented here**. `NewsletterDiscover` owns the one
 * `useSubscribe` mutation, the paid-portal branch and the in-flight row, and
 * passes them down — so a paid publication opens the price portal from a rail
 * card exactly as it does from the list, rather than sending the worker at a
 * paywall form.
 *
 * **The rule these cards keep is "never link OUT to a publisher", not "no
 * anchors".** A person card is now a `<Link>` to `/creator/:id` — an in-app
 * route, where the bio and socials the first bullet stripped off the card
 * actually live. The tests assert the absence of `target="_blank"` links rather
 * than the absence of `<a>`, because the second is a proxy that would forbid
 * in-app navigation too.
 */
export interface EntityResultsProps {
  query: string;
  /** Fixture/testing seam — bypass the fetch and render these results directly. */
  results?: EntitySearchResult[];
  /**
   * The merged catalog list for this same query, keyed by domain.
   *
   * `EntitySearchResult` carries neither `paid` nor `subscribed`, and
   * `NewsletterDiscover` has already fetched both for the same query. Joining on
   * domain is what lets a rail card know to open the price portal and to render
   * as already-subscribed — no extra request, no change to the search service.
   */
  catalogByDomain?: Map<string, DiscoverItem>;
  /**
   * Every domain this reader is subscribed to, from `GET /subscriptions`.
   *
   * `catalogByDomain` only knows the publications the *newsletter* search legs
   * returned for this query. Entity search resolves publications those legs
   * miss, and for one of those the catalog join misses too — so before this
   * prop existed the fallback below hardcoded `subscribed: false` and the card
   * could never leave the Subscribe state. The POST succeeded; the rail card
   * sat there saying "Subscribe" while the identical row in the list below
   * flipped to "Subscribed", because that list *is* refetched.
   */
  subscribedDomains?: ReadonlySet<string>;
  /** The owner's subscribe handler, including its paid-portal branch. */
  onSubscribe?: (item: DiscoverItem, origin?: { x: number; y: number }) => void;
  /** Which single row is mid-flight, by `DiscoverItem.id`. */
  pendingId?: string | null;
}

export function EntityResults({
  query,
  results: override,
  catalogByDomain,
  subscribedDomains,
  onSubscribe,
  pendingId,
}: EntityResultsProps) {
  const { data } = useEntitySearch(query, { baseUrl: SEARCH_BASE });
  const results = override ?? data ?? [];
  if (query.trim().length === 0 || results.length === 0) return null;

  const people = results.filter((e) => e.type === 'creator');
  const publications = results.filter((e) => e.type !== 'creator');

  return (
    <section className="mb-6" data-testid="entity-results" aria-label="People and publications">
      {/* Two rails rather than one mixed row, and each carries its own heading.
          Rail builds its control labels from `label`, and reusing one
          accessible name across controls with different effects is ambiguous;
          the two card shapes differ too. A single outer heading over two
          unlabelled rows left no way to tell which row was which — visible
          only once rendered. */}
      {people.length > 0 && (
        <Rail label="People" heading={<RailHeading>People</RailHeading>} fade className="mb-2">
          {people.map((entity) => (
            <li key={`c-${entity.id}`} className="flex-none basis-[240px] snap-start">
              <CreatorCard entity={entity} />
            </li>
          ))}
        </Rail>
      )}

      {publications.length > 0 && (
        <Rail label="Publications" heading={<RailHeading>Publications</RailHeading>} fade>
          {publications.map((entity) => (
            <li key={`p-${entity.id}`} className="flex-none basis-[240px] snap-start">
              <PublicationCard
                entity={entity}
                item={toDiscoverItem(entity, catalogByDomain, subscribedDomains)}
                onSubscribe={onSubscribe}
                pendingId={pendingId}
              />
            </li>
          ))}
        </Rail>
      )}
    </section>
  );
}

/**
 * The shape the subscribe path wants, from the shape entity search returns.
 *
 * Prefers the catalog row when the same domain is in it — that is the only
 * source of `paid`, `plans` and `subscribed`. Falls back to the entity itself
 * so a publication the catalog has never heard of is still subscribable.
 *
 * `Publication.id` **is** the domain server-side (`services/search/app/entities.py`),
 * the same key `/discover` results carry, so the two join cleanly and the id
 * sent to the API matches either way.
 *
 * `subscribedDomains` is the fallback's only source of `subscribed`. It is keyed
 * on the same id — `GET /subscriptions` returns the domain — which is why it can
 * answer for a publication the catalog leg never returned.
 */
export function toDiscoverItem(
  entity: Pick<EntitySearchResult, 'id' | 'name' | 'domain' | 'description'> & {
    signupUrl?: string;
    category?: string;
    subscribers?: number;
  },
  catalogByDomain?: Map<string, DiscoverItem>,
  subscribedDomains?: ReadonlySet<string>,
): DiscoverItem {
  const catalog = catalogByDomain?.get(entity.domain);
  if (catalog) return catalog;
  return {
    id: entity.id,
    name: entity.name,
    domain: entity.domain,
    description: entity.description,
    source: 'catalog',
    // The search service defaults this to `''`, and the subscribe body
    // validates `z.string().url()` — the owner's handler omits a falsy one
    // rather than sending it, which is why an empty string is safe to carry.
    signupUrl: entity.signupUrl ?? '',
    // Both keys, because the two are the same value for a publication
    // (`Publication.id` is the domain) but only by construction — a persisted
    // row with a blank domain would otherwise silently answer "not subscribed".
    subscribed: subscribedDomains
      ? subscribedDomains.has(entity.id) || subscribedDomains.has(entity.domain)
      : false,
    // Unknown from entity search. A publication the catalog does not know is
    // treated as free here; the server still refuses a paid source before the
    // worker opens a browser, so the worst case is a missing price portal, not
    // an unauthorised charge.
    paid: false,
    plans: [],
    ...(entity.category ? { category: entity.category } : {}),
    ...(entity.subscribers ? { subscribers: entity.subscribers } : {}),
  };
}

/** The heading style shared by every rail in the app. */
function RailHeading({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="text-[13px] font-bold uppercase tracking-wide text-[color:var(--text-muted)]">
      {children}
    </h2>
  );
}

function CardShell({ children }: { children: React.ReactNode }) {
  return (
    <article className="flex h-full min-h-[168px] flex-col rounded-2xl border border-[color:var(--n-200)] bg-[color:var(--n-100)] p-4">
      {children}
    </article>
  );
}

/**
 * A creator, compacted.
 *
 * Socials, recent posts and related names are gone from the card — detail, not
 * scan. They are not gone from the product: tapping the card opens
 * `/creator/:id`, which is where that detail now lives.
 *
 * It used to re-seed the search with the creator's name instead. That surfaced
 * their publications, and nothing else the entity already carried — so the one
 * thing a reader could do with a person was turn them back into a query.
 *
 * The name travels in router state because a creator resolved by the live pass
 * may not be in the persisted graph that `/creators/{id}` reads; the page falls
 * back to a name search when the id misses.
 */
function CreatorCard({ entity }: { entity: EntitySearchResult }) {
  const count = entity.publications.length;
  return (
    <CardShell>
      <Link
        to={creatorPath(entity.id)}
        state={{ creatorName: entity.name }}
        data-testid={`entity-creator-${entity.id}`}
        className="flex flex-1 flex-col text-left"
      >
        <div className="flex items-center gap-2.5">
          <Avatar image={entity.image} name={entity.name} />
          <div className="min-w-0">
            <h3 className="truncate text-sm font-semibold text-[color:var(--n-900)]">
              {entity.name}
            </h3>
            <span className="text-[11px] font-bold uppercase tracking-wide text-[color:var(--text-muted)]">
              Creator
            </span>
          </div>
        </div>
        {entity.description ? (
          <p className="mt-2 line-clamp-2 text-[13px] leading-relaxed text-[color:var(--n-700)]">
            {entity.description}
          </p>
        ) : null}
        {count > 0 ? (
          <span className="mt-auto pt-2 text-[13px] font-medium text-[color:var(--accent)]">
            {count} {count === 1 ? 'newsletter' : 'newsletters'} →
          </span>
        ) : null}
      </Link>
    </CardShell>
  );
}

function PublicationCard({
  entity,
  item,
  onSubscribe,
  pendingId,
}: {
  entity: EntitySearchResult;
  item: DiscoverItem;
  onSubscribe?: ((item: DiscoverItem, origin?: { x: number; y: number }) => void) | undefined;
  pendingId?: string | null | undefined;
}) {
  const pending = pendingId === item.id;
  return (
    <CardShell>
      <div className="flex items-center gap-2.5">
        <NewsletterLogo domain={entity.domain} name={entity.name} size={32} />
        <div className="min-w-0">
          <h3 className="truncate text-sm font-semibold text-[color:var(--n-900)]">
            {entity.name}
          </h3>
          <span className="truncate text-[11px] text-[color:var(--text-muted)]">
            {entity.subscribers > 0
              ? `${formatReaders(entity.subscribers)} readers`
              : entity.domain}
          </span>
        </div>
      </div>

      {entity.description ? (
        <p className="mt-2 line-clamp-2 text-[13px] leading-relaxed text-[color:var(--n-700)]">
          {entity.description}
        </p>
      ) : null}

      <div className="mt-auto pt-3">
        {item.subscribed ? (
          <span
            data-testid={`entity-subscribed-${item.id}`}
            className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[color:var(--text-muted)]"
          >
            Subscribed
          </span>
        ) : (
          <button
            type="button"
            disabled={!onSubscribe || pending}
            onClick={(e) => onSubscribe?.(item, { x: e.clientX, y: e.clientY })}
            data-testid={`entity-subscribe-${item.id}`}
            className="w-full rounded-lg bg-[color:var(--accent)] px-3 py-1.5 text-[13px] font-semibold text-[color:var(--n-50)] transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {pending ? 'Adding…' : item.paid ? 'See plans' : 'Subscribe'}
          </button>
        )}
      </div>
    </CardShell>
  );
}

function Avatar({ image, name }: { image: string; name: string }) {
  const [broken, setBroken] = useState(false);
  const initials = name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');
  if (image && !broken) {
    return (
      <img
        src={image}
        alt=""
        width={32}
        height={32}
        onError={() => setBroken(true)}
        className="h-8 w-8 shrink-0 rounded-full object-cover"
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[color:var(--n-200)] text-xs font-semibold text-[color:var(--n-700)]"
    >
      {initials || '?'}
    </span>
  );
}

export type { EntityPublicationBrief };
