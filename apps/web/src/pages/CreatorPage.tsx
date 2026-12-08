import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import type { EntityPublicationBrief, EntitySearchResult } from '@nevarro/api-client';
import { useCreator, useEntitySearch } from '@nevarro/hooks';
import { ErrorState, LoadingState } from '@nevarro/ui';
import { CreatorAvatar } from '../components/discover/CreatorAvatar';
import { NewsletterLogo } from '../components/inbox/NewsletterLogo';
import { toDiscoverItem } from '../components/inbox/EntityResults';
import { useDiscoverSubscribe } from '../lib/discover/use-discover-subscribe';
import { PaidNewsletterPortal } from '../components/inbox/PaidNewsletterPortal';
import { formatReaders } from '../lib/discover/format';
import { useDocumentTitle } from '../lib/page-meta';
import { creatorPath } from '../lib/directory';
import { SEARCH_BASE } from '../lib/config';

/**
 * One creator.
 *
 * Discover has always fetched everything on this page and thrown almost all of
 * it away. `EntitySearchResult` carries a bio, socials, a website, the person's
 * publications, their recent posts and related names; the card showed a face, a
 * name and a count, and tapping it re-ran their name as a search.
 *
 * `EntityResults` records *why* — bio, socials and recent posts were pulled off
 * the cards because "three results pushed the actual subscribable list off
 * screen". That argument is about a scan surface. This is the other surface,
 * the one that argument implies: detail, reached by choice.
 *
 * AUTHED AND CLIENT-ONLY, DELIBERATELY
 * ────────────────────────────────────
 * The data is a live `SEARCH_BASE` fetch behind `require_session`, and
 * `entry-prerender.tsx` throws on any network call during render — so this page
 * cannot be pre-rendered and must not claim crawler metadata. It uses
 * `useDocumentTitle`, not `usePageMeta`, and needs a `@spa` entry in the
 * Caddyfile (`tests/caddy-spa-fallback.test.ts` enforces that).
 *
 * Contrast with `/newsletter/:slug`, which is public, pre-rendered and catalog-
 * backed. These are different pages for different readers and should stay so.
 */
export function CreatorPage() {
  const { id } = useParams<{ id: string }>();
  const location = useLocation();
  // The linking card knows the name; carrying it lets the fallback below run
  // without a round trip, and gives the page a title before anything resolves.
  const hintedName = (location.state as { creatorName?: string } | null)?.creatorName;

  const byId = useCreator(id, { baseUrl: SEARCH_BASE });

  /**
   * The fallback, and why it exists.
   *
   * `/creators/{id}` reads the catalog graph merged with persisted entities. A
   * creator discovered by the *live* pass during someone's search exists in that
   * request's graph and may never have been persisted — so a link that worked
   * when the card was rendered can 404 a moment later. Re-running their name
   * through `/search` rebuilds the live graph and finds them again.
   *
   * Only on a real miss, and only when we know the name: it is a second request,
   * not a default.
   */
  const missed = byId.isError;
  const search = useEntitySearch(missed && hintedName ? hintedName : '', {
    baseUrl: SEARCH_BASE,
  });
  const fromSearch = search.data?.find(
    (e) => e.type === 'creator' && (e.id === id || e.name === hintedName),
  );

  const creator = byId.data ?? fromSearch;
  useDocumentTitle(creator?.name ?? hintedName ?? 'Creator');

  if (byId.isLoading || (missed && hintedName && search.isLoading)) {
    return (
      <Shell>
        <LoadingState ariaLabel="Loading creator" />
      </Shell>
    );
  }

  if (!creator) {
    return (
      <Shell>
        <ErrorState
          title="We couldn’t find that creator"
          description="They may have been renamed, or only exist in a live search result. Try searching for them in Discover."
          cta={
            <Link
              to="/home?space=discover"
              className="inline-flex min-h-[44px] items-center rounded-xl bg-[color:var(--accent)] px-5 text-sm font-semibold text-[color:var(--n-50)]"
            >
              Back to Discover
            </Link>
          }
        />
      </Shell>
    );
  }

  return <CreatorBody creator={creator} />;
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-[860px] px-6 pb-24 pt-8 sm:px-10">
      <Link
        to="/home?space=discover"
        className="text-sm font-medium text-[color:var(--accent)] hover:underline"
      >
        ← Discover
      </Link>
      <div className="mt-6">{children}</div>
    </div>
  );
}

function CreatorBody({ creator }: { creator: EntitySearchResult }) {
  const { subscribe, pendingId, portalItem, confirmPaid, closePortal } = useDiscoverSubscribe();
  const reach = creator.publications.reduce((sum, p) => sum + (p.subscribers ?? 0), 0);

  return (
    <Shell>
      <div className="flex items-center gap-5">
        <span className="shrink-0">
          <CreatorAvatar name={creator.name} image={creator.image} seed={creator.id} size={88} />
        </span>
        <div className="min-w-0">
          <h1 className="text-balance text-3xl font-semibold leading-[1.1] tracking-tight text-[color:var(--n-900)] sm:text-4xl">
            {creator.name}
          </h1>
          <p className="mt-1.5 text-sm text-[color:var(--text-muted)]">
            {creator.publications.length > 0
              ? `${creator.publications.length} ${
                  creator.publications.length === 1 ? 'newsletter' : 'newsletters'
                }`
              : 'Creator'}
            {reach > 0 ? ` · ${formatReaders(reach)} readers` : ''}
          </p>
        </div>
      </div>

      {/* A bio is the exception, not the rule: catalog creators are minted from
          an author string with no description at all, and only the live pass
          fills one in. So the block is omitted rather than reserved — an empty
          quote box under someone's name reads as a fault. */}
      {creator.description ? (
        <p className="mt-6 text-balance text-lg leading-relaxed text-[color:var(--n-700)]">
          {creator.description}
        </p>
      ) : null}

      <Links creator={creator} />

      {creator.topics.length > 0 ? (
        <ul className="mt-6 flex flex-wrap gap-2" aria-label="Topics">
          {creator.topics.slice(0, 8).map((t) => (
            <li
              key={t}
              className="rounded-full bg-[color:var(--n-100)] px-3 py-1 text-xs font-medium text-[color:var(--n-700)]"
            >
              {t}
            </li>
          ))}
        </ul>
      ) : null}

      <Newsletters creator={creator} onSubscribe={subscribe} pendingId={pendingId} />

      <RecentPosts creator={creator} />
      <Related creator={creator} />

      {portalItem ? (
        <PaidNewsletterPortal
          item={portalItem}
          pending={pendingId === portalItem.id}
          onConfirm={confirmPaid}
          onClose={closePortal}
        />
      ) : null}
    </Shell>
  );
}

/**
 * Website + socials.
 *
 * `rel="nofollow noopener"` and `target="_blank"`: these are links to someone
 * else's property that we are republishing, matching how `PublicationPage`
 * treats a publisher's own signup URL.
 */
function Links({ creator }: { creator: EntitySearchResult }) {
  const links = [
    ...(creator.website ? [{ platform: 'Website', url: creator.website }] : []),
    ...creator.social,
  ];
  if (links.length === 0) return null;
  return (
    <ul className="mt-6 flex flex-wrap gap-2" aria-label="Links">
      {links.map((l) => (
        <li key={`${l.platform}-${l.url}`}>
          <a
            href={l.url}
            target="_blank"
            rel="nofollow noopener"
            className="inline-flex min-h-[36px] items-center rounded-xl border border-[color:var(--n-300)] px-3.5 text-sm font-medium text-[color:var(--n-900)] transition-colors hover:bg-[color:var(--n-100)]"
          >
            {labelFor(l.platform)} ↗
          </a>
        </li>
      ))}
    </ul>
  );
}

/** "twitter" → "Twitter". The service stores platform keys lowercase. */
function labelFor(platform: string): string {
  if (!platform) return 'Link';
  return platform.charAt(0).toUpperCase() + platform.slice(1);
}

/**
 * Their newsletters — and the reason this page earns its place.
 *
 * Each subscribes **in place**, through `useDiscoverSubscribe`, the one
 * provisioned path (`followups/five-subscribe-paths-unified.md` is the record of
 * what happens when a surface grows its own). It reuses `toDiscoverItem` so the
 * paid-portal branch and the id the API receives are identical to the rail's.
 *
 * `EntityPublicationBrief` carries no `paid`/`plans` and no catalog row is in
 * hand here, so these are treated as free — the same assumption `EntityResults`
 * documents, with the same backstop: the server refuses a paid source before a
 * worker opens a browser, so the worst case is a missing price portal.
 */
function Newsletters({
  creator,
  onSubscribe,
  pendingId,
}: {
  creator: EntitySearchResult;
  onSubscribe: (item: ReturnType<typeof toDiscoverItem>) => void;
  pendingId: string | null;
}) {
  if (creator.publications.length === 0) {
    return (
      <section className="mt-10">
        <h2 className="text-xl font-semibold text-[color:var(--n-900)]">Newsletters</h2>
        <p className="mt-3 text-sm text-[color:var(--text-muted)]">
          We don’t have a newsletter linked to {creator.name} yet.
        </p>
      </section>
    );
  }
  return (
    <section className="mt-10">
      <h2 className="text-xl font-semibold text-[color:var(--n-900)]">Newsletters</h2>
      <ul className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
        {creator.publications.map((p) => (
          <NewsletterCard
            key={p.id}
            publication={p}
            onSubscribe={onSubscribe}
            pending={pendingId === p.id}
          />
        ))}
      </ul>
    </section>
  );
}

function NewsletterCard({
  publication: p,
  onSubscribe,
  pending,
}: {
  publication: EntityPublicationBrief;
  onSubscribe: (item: ReturnType<typeof toDiscoverItem>) => void;
  pending: boolean;
}) {
  const item = toDiscoverItem({
    id: p.id,
    name: p.name,
    domain: p.domain,
    description: '',
    signupUrl: p.signupUrl,
    ...(p.subscribers ? { subscribers: p.subscribers } : {}),
  });
  return (
    <li className="flex flex-col rounded-2xl border border-[color:var(--n-200)] bg-[color:var(--n-100)] p-4">
      <div className="flex items-center gap-2.5">
        <NewsletterLogo domain={p.domain} name={p.name} size={32} />
        <div className="min-w-0">
          <h3 className="truncate text-sm font-semibold text-[color:var(--n-900)]">{p.name}</h3>
          <span className="truncate text-[11px] text-[color:var(--text-muted)]">
            {p.subscribers > 0 ? `${formatReaders(p.subscribers)} readers` : p.domain}
          </span>
        </div>
      </div>
      <div className="mt-auto pt-3">
        <button
          type="button"
          disabled={pending}
          onClick={() => onSubscribe(item)}
          data-testid={`creator-subscribe-${p.id}`}
          className="w-full rounded-lg bg-[color:var(--accent)] px-3 py-1.5 text-[13px] font-semibold text-[color:var(--n-50)] transition-opacity hover:opacity-90 disabled:opacity-50"
        >
          {pending ? 'Adding…' : 'Subscribe'}
        </button>
      </div>
    </li>
  );
}

function RecentPosts({ creator }: { creator: EntitySearchResult }) {
  if (creator.content.length === 0) return null;
  return (
    <section className="mt-10">
      <h2 className="text-xl font-semibold text-[color:var(--n-900)]">Recently published</h2>
      <ul className="mt-4 space-y-3">
        {creator.content.slice(0, 6).map((c) => (
          <li key={c.id}>
            <a
              href={c.url}
              target="_blank"
              rel="nofollow noopener"
              className="block rounded-xl border border-[color:var(--n-200)] p-3.5 transition-colors hover:bg-[color:var(--n-100)]"
            >
              <span className="block text-sm font-medium text-[color:var(--n-900)]">{c.title}</span>
              {c.summary ? (
                <span className="mt-1 block line-clamp-2 text-[13px] leading-relaxed text-[color:var(--text-muted)]">
                  {c.summary}
                </span>
              ) : null}
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Related({ creator }: { creator: EntitySearchResult }) {
  const navigate = useNavigate();
  if (creator.related.length === 0) return null;
  return (
    <section className="mt-10">
      <h2 className="text-xl font-semibold text-[color:var(--n-900)]">Related creators</h2>
      <ul className="mt-4 flex flex-wrap gap-2">
        {creator.related.map((r) => (
          <li key={r.id}>
            {/* `navigate` with state rather than a bare `<Link>`: the name is what
                rescues a live-only creator whose id the graph has not persisted,
                and there is nowhere else on the target page to get it. */}
            <button
              type="button"
              onClick={() => navigate(creatorPath(r.id), { state: { creatorName: r.name } })}
              className="inline-flex min-h-[36px] items-center rounded-xl border border-[color:var(--n-300)] px-3.5 text-sm font-medium text-[color:var(--n-900)] transition-colors hover:bg-[color:var(--n-100)]"
            >
              {r.name}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
