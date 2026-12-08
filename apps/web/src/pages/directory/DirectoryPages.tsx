import { Link, useParams, useSearchParams } from 'react-router-dom';
import { PublicChrome } from '../../components/public/PublicChrome';
import { NotFoundPage } from '../NotFound';
import { usePageMeta } from '../../lib/page-meta';
import {
  categoryIsIndexable,
  categoryPath,
  categoryPublications,
  directoryCategories,
  directoryPath,
  directoryPublications,
  pageCount,
  paginate,
} from '../../lib/directory';
import { categoryLabel, categoryMeta, directoryMeta } from './directory.meta';
import { publishableCollections } from '@nevarro/catalog';
import { collectionPath } from './CollectionPage';
import { COMPARISONS, comparisonPath } from '../compare/comparisons';
import {
  BackToDirectory,
  Breadcrumb,
  CategoryPills,
  Pagination,
  PublicationGrid,
} from '../../components/directory/DirectoryBits';
import {
  DirectorySearchBox,
  DirectorySearchResults,
} from '../../components/directory/DirectorySearch';

/**
 * The directory index and the category listings.
 *
 * Pagination is the subtle part. Every page gets a SELF-referencing canonical —
 * `/newsletters/page/3` canonicalises to itself, never back to `/newsletters`.
 * Canonicalising page 2+ to page 1 is the common shortcut and it tells a crawler
 * that the 213 publications not on page 1 do not exist as far as this site is
 * concerned. There is deliberately no `rel="prev"`/`rel="next"` either: Google
 * announced it stopped using them, so they would be markup nobody reads.
 */

function pageParam(raw: string | undefined): number | null {
  if (raw === undefined) return 1;
  if (!/^[1-9][0-9]*$/.test(raw)) return null; // "01", "0", "abc" are not pages
  return Number(raw);
}

export function DirectoryIndexPage() {
  const { page: rawPage } = useParams<{ page?: string }>();
  const page = pageParam(rawPage);
  const all = directoryPublications();
  const total = pageCount(all.length);

  if (page === null || page > total) return <NotFoundPage />;
  return <DirectoryIndexBody page={page} total={total} count={all.length} />;
}

function DirectoryIndexBody({
  page,
  total,
  count,
}: {
  page: number;
  total: number;
  count: number;
}) {
  const [params] = useSearchParams();
  const query = (params.get('q') ?? '').trim();

  // Two different pages share this component, and they want opposite things
  // from a crawler.
  //
  // Bare `/newsletters` is a real landing page: canonical, indexable.
  //
  // `/newsletters?q=anything` is one of unboundedly many, each a thin slice of
  // the same catalog — the classic query-permutation trap. It gets `noindex,
  // follow`: skip this listing, still crawl out to the publication pages it
  // links to, which are the pages worth having.
  //
  // A self-referencing canonical was doing this job alone. It is the weaker
  // signal (a hint, not a directive), and the two must not be combined —
  // `noindex` alongside a canonical pointing at a DIFFERENT URL is conflicting,
  // and Google may resolve it by applying the `noindex` to the canonical target.
  // That would deindex `/newsletters` itself. `usePageMeta` drops the canonical
  // whenever `noindex` is set, so this call cannot ship both.
  const isSearch = query.length > 0;
  usePageMeta(directoryMeta(page, count), directoryPath(page), { noindex: isSearch });
  const items = paginate(directoryPublications(), page);
  const categories = directoryCategories();

  return (
    <PublicChrome>
      <div className="mx-auto max-w-5xl px-6 pb-20 pt-12 sm:pt-16">
        <Breadcrumb trail={[{ label: 'Newsletters' }]} />
        <h1 className="mt-4 text-balance text-4xl font-semibold leading-[1.1] tracking-tight text-[color:var(--n-900)] sm:text-5xl">
          Newsletter directory
        </h1>
        <p className="mt-5 max-w-2xl text-balance text-lg text-[color:var(--text-muted)]">
          Search {count} newsletters by topic, title or writer — no account needed. Or browse by
          category and look through the whole list.
        </p>

        <DirectorySearchBox query={query} live />

        {/* The categories stay put while searching. They are the way out of a
            query that found nothing, and removing them would make an empty
            result a dead end. */}
        <CategoryPills categories={categories} />

        {query ? (
          <DirectorySearchResults query={query} />
        ) : (
          <>
            <PublicationGrid publications={items} />
            <Pagination page={page} total={total} hrefFor={directoryPath} />
          </>
        )}

        {/* The only route from the site to the curated lists and the
            comparisons. Without it they are orphans — generated, in the
            sitemap, and linked from nowhere a reader starting at / can reach.
            scripts/assert-link-graph.mjs fails the build if that returns. */}
        <section className="mt-14 border-t border-[color:var(--n-200)] pt-10">
          <h2 className="text-lg font-semibold">Curated lists</h2>
          <ul className="mt-3 space-y-1 text-sm">
            {publishableCollections().map((c) => (
              <li key={c.slug}>
                <Link to={collectionPath(c.slug)} className="underline">
                  {c.heading}
                </Link>
              </li>
            ))}
          </ul>

          {COMPARISONS.length > 0 ? (
            <>
              <h2 className="mt-6 text-lg font-semibold">How Nevarro compares</h2>
              <ul className="mt-3 space-y-1 text-sm">
                {COMPARISONS.map((c) => (
                  <li key={c.slug}>
                    <Link to={comparisonPath(c.slug)} className="underline">
                      {c.heading}
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </section>
      </div>
    </PublicChrome>
  );
}

export function CategoryPage() {
  const { category, page: rawPage } = useParams<{ category: string; page?: string }>();
  const page = pageParam(rawPage);
  const known = category !== undefined && directoryCategories().includes(category);

  if (!known || page === null) return <NotFoundPage />;
  const members = categoryPublications(category);
  const total = pageCount(members.length);
  if (page > total) return <NotFoundPage />;

  return <CategoryBody key={category} category={category} page={page} total={total} />;
}

function CategoryBody({
  category,
  page,
  total,
}: {
  category: string;
  page: number;
  total: number;
}) {
  const members = categoryPublications(category);
  // A category page whose every entry is `noindex` is a list of pages we are
  // telling crawlers not to read. Do not ask them to index the list either.
  const indexable = categoryIsIndexable(category);
  usePageMeta(
    categoryMeta(category, page, members.length),
    indexable ? categoryPath(category, page) : undefined,
  );

  const label = categoryLabel(category);
  return (
    <PublicChrome>
      <div className="mx-auto max-w-5xl px-6 pb-20 pt-12 sm:pt-16">
        <BackToDirectory />
        <Breadcrumb trail={[{ label: 'Newsletters', to: directoryPath() }, { label }]} />
        <h1 className="mt-4 text-balance text-4xl font-semibold leading-[1.1] tracking-tight text-[color:var(--n-900)] sm:text-5xl">
          {label.charAt(0).toUpperCase()}
          {label.slice(1)} newsletters
        </h1>
        <p className="mt-5 max-w-2xl text-lg text-[color:var(--text-muted)]">
          {members.length} {label} {members.length === 1 ? 'newsletter' : 'newsletters'} in the
          Nevarro directory.
        </p>

        {/* Submit-only here, unlike the index: a category page is a listing
            someone chose, and yanking them out of it on the first keystroke
            would be the box deciding they had changed their mind. */}
        <DirectorySearchBox query="" />

        {/* The sibling categories stay on screen, with this one marked current.
            Landing on a category from search used to be a cul-de-sac: the only
            way to another was back to the index and out again. */}
        <CategoryPills categories={directoryCategories()} active={category} />

        <PublicationGrid publications={paginate(members, page)} />
        <Pagination page={page} total={total} hrefFor={(n) => categoryPath(category, n)} />
      </div>
    </PublicChrome>
  );
}
