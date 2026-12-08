import { Link } from 'react-router-dom';
import type { Publication } from '@nevarro/catalog';
import { isIndexable, isRealCategory } from '@nevarro/catalog';
import { NewsletterLogo } from '../inbox/NewsletterLogo';
import { publicationPath, categoryPath, directoryPath } from '../../lib/directory';
import { categoryLabel } from '../../pages/directory/directory.meta';

/**
 * The shared pieces of the directory.
 *
 * TWO THINGS THAT WERE WRONG HERE AND ARE WORTH NOT REDOING.
 *
 * Colours come from the design tokens (`--n-*`, `--text-muted`), never from raw
 * Tailwind neutrals. The first version used `border-neutral-200
 * dark:border-neutral-800` throughout, which looks approximately right and is
 * not the same thing: the tokens are CSS-variable backed, already carry both
 * themes, and `packages/ui`'s contrast audit is written against them. Hand-
 * picking `neutral-*` opts out of that audit and drifts from every other
 * surface in the app.
 *
 * The type and spacing scale matches the marketing pages rather than the authed
 * inbox. The directory is a public reading surface people arrive at from a
 * search result, not a tool they keep open all day, and it was built at inbox
 * density by accident — small text, tight rows, no logos.
 *
 * Everything renders during the build with `renderToString`, so anything
 * needing a browser API at render time fails the build rather than degrading.
 * `NewsletterLogo` is safe: its pixel-egg hook has a `getServerSnapshot`, and
 * the `<img>` falls back to a deterministic initials chip on error — so there
 * is always a mark, including before any JavaScript runs.
 */

export function PublicationCard({ publication }: { publication: Publication }) {
  const p = publication;
  return (
    <li className="group relative rounded-2xl border border-[color:var(--n-200)] bg-[color:var(--n-50)] p-5 shadow-sm transition-shadow hover:shadow-md">
      <div className="flex items-start gap-3.5">
        <span className="shrink-0">
          <NewsletterLogo domain={p.domain} name={p.name} size={44} />
        </span>
        <div className="min-w-0">
          <h3 className="text-base font-semibold leading-snug text-[color:var(--n-900)]">
            {/* The whole card is the target. A 44px logo beside a 14px link is a
                small tap area pretending to be a big one; `after:absolute`
                stretches the anchor over the card without nesting anything. */}
            <Link
              to={publicationPath(p.slug)}
              className="after:absolute after:inset-0 after:content-[''] hover:underline"
            >
              {p.name}
            </Link>
          </h3>
          <p className="mt-1.5 line-clamp-2 text-sm leading-relaxed text-[color:var(--text-muted)]">
            {p.description}
          </p>
        </div>
      </div>

      <p className="mt-4 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[color:var(--text-muted)]">
        {/* No chip for `uncategorized` — a card that leads with "Uncategorized"
            is telling the reader about a gap in our data rather than about the
            publication. 80 of the crawled rows land there. */}
        {isRealCategory(p.category) ? (
          <span className="rounded-full bg-[color:var(--n-100)] px-2.5 py-1 font-medium text-[color:var(--n-700)]">
            {categoryLabel(p.category)}
          </span>
        ) : null}
        {p.author ? <span className="text-[color:var(--n-700)]">{p.author}</span> : null}
        {p.region !== 'Global' ? <span>{p.region}</span> : null}
      </p>
    </li>
  );
}

export function PublicationGrid({ publications }: { publications: readonly Publication[] }) {
  return (
    <ul className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {publications.map((p) => (
        <PublicationCard key={p.slug} publication={p} />
      ))}
    </ul>
  );
}

/** Category pills — the main way into the directory, and big enough to tap. */
export function CategoryPills({
  categories,
  active,
}: {
  categories: string[];
  active?: string | undefined;
}) {
  return (
    <nav aria-label="Categories" className="mt-8 flex flex-wrap gap-2">
      {categories.map((c) => {
        const current = c === active;
        return (
          <Link
            key={c}
            to={categoryPath(c)}
            aria-current={current ? 'page' : undefined}
            className={
              current
                ? 'inline-flex min-h-[40px] items-center rounded-full bg-[color:var(--n-900)] px-4 text-sm font-medium text-[color:var(--n-50)]'
                : 'inline-flex min-h-[40px] items-center rounded-full border border-[color:var(--n-200)] bg-[color:var(--n-50)] px-4 text-sm font-medium text-[color:var(--n-700)] transition-colors hover:bg-[color:var(--n-100)] hover:text-[color:var(--n-900)]'
            }
          >
            {categoryLabel(c)}
          </Link>
        );
      })}
    </nav>
  );
}

/**
 * An explicit way out of a directory page.
 *
 * The breadcrumb below is 12px muted text, and on a 390px viewport it was the
 * ONLY exit above the fold — the header's "Newsletters" link is desktopOnly and
 * hidden there, and "All newsletters" at the foot of a category sat 3,564px
 * down. Measured in a browser, not guessed. So this is a real control:
 * readable, its own row, 44px touch target.
 */
export function BackToDirectory({ label = 'All newsletters' }: { label?: string }) {
  return (
    <p className="mb-3">
      <Link
        to={directoryPath()}
        className="-ml-2 inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-2 text-sm font-medium text-[color:var(--n-700)] transition-colors hover:bg-[color:var(--n-100)] hover:text-[color:var(--n-900)]"
      >
        <span aria-hidden="true">&larr;</span>
        {label}
      </Link>
    </p>
  );
}

export function Breadcrumb({ trail }: { trail: Array<{ label: string; to?: string }> }) {
  return (
    <nav aria-label="Breadcrumb" className="text-xs text-[color:var(--text-muted)]">
      <ol className="flex flex-wrap items-center gap-1.5">
        {trail.map((crumb, i) => (
          <li key={crumb.label} className="flex items-center gap-1.5">
            {i > 0 ? <span aria-hidden="true">/</span> : null}
            {crumb.to ? (
              <Link to={crumb.to} className="hover:text-[color:var(--n-900)] hover:underline">
                {crumb.label}
              </Link>
            ) : (
              <span aria-current="page">{crumb.label}</span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

/**
 * Numbered pagination, rendered as real links.
 *
 * No `rel="prev"`/`rel="next"`: Google announced it stopped using them. What
 * matters is that page 2 is a real crawlable URL with its own self-referencing
 * canonical — never canonicalised back to page 1, which would tell a crawler
 * that most of the directory does not exist.
 */
export function Pagination({
  page,
  total,
  hrefFor,
}: {
  page: number;
  total: number;
  hrefFor: (page: number) => string;
}) {
  if (total <= 1) return null;
  const pages = Array.from({ length: total }, (_, i) => i + 1);
  return (
    <nav className="mt-12 flex flex-wrap items-center gap-2" aria-label="Pagination">
      {pages.map((n) => (
        <Link
          key={n}
          to={hrefFor(n)}
          aria-current={n === page ? 'page' : undefined}
          className={
            n === page
              ? 'inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl bg-[color:var(--n-900)] px-3 text-sm font-medium text-[color:var(--n-50)]'
              : 'inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-[color:var(--n-200)] px-3 text-sm font-medium text-[color:var(--n-700)] transition-colors hover:bg-[color:var(--n-100)]'
          }
        >
          {n}
        </Link>
      ))}
    </nav>
  );
}

/**
 * The publisher correction and removal link.
 *
 * On every publication page including the `noindex` ones — a publisher who
 * finds their page needs it whether or not a crawler was told to read it.
 * Publishing hundreds of pages about other people's businesses with no way to
 * object is how a discovery layer becomes a grievance.
 */
export function PublisherNotice({ publication }: { publication: Publication }) {
  return (
    <aside className="mt-12 rounded-2xl border border-[color:var(--n-200)] bg-[color:var(--n-100)] p-5">
      <h2 className="text-sm font-semibold text-[color:var(--n-900)]">
        Do you publish {publication.name}?
      </h2>
      <p className="mt-1.5 text-sm leading-relaxed text-[color:var(--text-muted)]">
        This page is compiled from public information. If anything here is wrong, or you would
        rather not be listed at all, tell us and we will correct or remove it.
      </p>
      <Link
        to={`/publishers/request?publication=${encodeURIComponent(publication.slug)}`}
        className="mt-4 inline-flex min-h-[44px] items-center rounded-xl border border-[color:var(--n-300)] bg-[color:var(--n-50)] px-4 text-sm font-medium text-[color:var(--n-900)] transition-colors hover:bg-[color:var(--n-100)]"
      >
        Request a correction or removal
      </Link>
    </aside>
  );
}

/*
 * REMOVED, AND NOT TO BE REBUILT: the publisher badge ("Put this on your site").
 *
 * It offered every publication page a copy-paste `<img>` snippet pointing at
 * `/badge/<slug>.svg` on our own origin. Two problems, and the second is the
 * one that matters:
 *
 *  1. The snippet was handed out to be pasted into hundreds of third-party
 *     sites, where every render is a request to us carrying that site's
 *     visitors' IPs, user-agents and `Referer`. We did not ask those readers
 *     for anything and we had nothing to tell them. That is a tracking pixel
 *     whatever we called it, and it sat under someone else's masthead.
 *
 *  2. The SVG was served from OUR origin with content derived from the
 *     catalog. An SVG fetched as a document — not through `<img>` — executes
 *     script in the origin that served it, so `/badge/*.svg` was a permanent,
 *     catalog-fed script-injection surface on nevarroapp.com, one escaping
 *     bug away from session-stealing on the app itself. The escaping in
 *     `lib/badge.ts` looked correct; that is not the same as the surface being
 *     safe to keep, and it is nowhere near worth an embed widget.
 *
 * The route, the generator (`lib/badge.ts`), the `BADGES` prerender emitter and
 * the card were all deleted together, on purpose. Removing only the card while
 * leaving `/badge/*.svg` served would have kept the entire attack surface and
 * lost only the feature. Publishers reach us through `PublisherNotice`, which is
 * a link to a correction form and asks nobody's readers for anything.
 *
 * AND THEN IT CAME BACK, WHICH IS WHY THIS SECTION IS WORDED THE WAY IT IS.
 * A later change added `PublisherLinkBack` + `lib/publisher-embed.ts`: the same
 * card, the same copy-paste offer, with the mark INLINE instead of fetched from
 * `/badge/<slug>.svg`. The argument for it was technically sound — an inline SVG
 * issues no request to us and is served from the publisher's origin, so it has
 * neither of the two properties listed above — and it shipped to production for
 * weeks. It has now been removed on an explicit product decision: Nevarro does
 * not hand out an embed snippet, in any form.
 *
 * So the rule is not "no `<img>` badge", and reasoning from the two numbered
 * problems above to "therefore an inline one is fine" is the exact path that
 * already reintroduced this once. THE RULE IS: no publisher badge, embed,
 * link-back snippet or copy-paste markup block on a publication page, inline SVG
 * included, however well-behaved. `tests/no-publisher-badge.test.ts` fails the
 * build on both shapes, and `scripts/verify-web-routing.sh` holds the same line
 * against the served bytes. If an embed is ever wanted again it needs a fresh
 * decision from the maintainer, not a re-derivation from this comment.
 */

/** Shown on pages we are not asking search engines to index, so it is not a secret. */
export function NotIndexedNote() {
  return (
    <p className="mt-8 text-xs text-[color:var(--text-muted)]">
      This entry is a stub — we have not written about this publication yet, so it is not listed in
      our sitemap or offered to search engines.{' '}
      <Link to={directoryPath()} className="underline hover:text-[color:var(--n-900)]">
        Browse the full directory
      </Link>
      .
    </p>
  );
}

export function isPublicationIndexable(p: Publication): boolean {
  return isIndexable(p);
}
