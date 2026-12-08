import { Link, useParams } from 'react-router-dom';
import {
  COLLECTIONS,
  COLLECTION_YEAR,
  reviewIsCurrent,
  bySlug,
  collectionEntries,
  publishableCollections,
  type Collection,
} from '@nevarro/catalog';
import { PublicChrome } from '../../components/public/PublicChrome';
import { NotFoundPage } from '../NotFound';
import { usePageMeta, type PageMeta } from '../../lib/page-meta';
import type { LocalizedCopy } from '../../lib/i18n/language';
import { categoryPath, directoryPath, publicationPath } from '../../lib/directory';
import { categoryLabel } from './directory.meta';
import { Breadcrumb } from '../../components/directory/DirectoryBits';

export const COLLECTION_ROOT = '/best';

export function collectionPath(slug: string): string {
  // No trailing slash, and no year. The rest of the site serves flat `.html`
  // files with no trailing slash; mixing the two conventions on one host means
  // one of them 301s, and a redirect between a canonical and a sitemap entry is
  // the bug the whole pre-render setup exists to avoid.
  return `${COLLECTION_ROOT}/${slug}`;
}

export function collectionMeta(
  collection: Collection,
  count: number,
  now?: Date,
): LocalizedCopy<PageMeta> {
  // The year goes HERE, never in the slug. A year in a URL is permanent
  // maintenance debt and a page that is visibly stale every January.
  //
  // And it goes here ONLY while the review behind it is current. "The best AI
  // newsletters in 2026" asserts that somebody read the list during 2026; if
  // nobody has, that title is the most confident thing on a stale page and
  // nothing about the page looks any different. So the claim expires on its own
  // rather than being carried forward by the next build. The page still
  // publishes — an unreviewed list is not thereby wrong, it is just not
  // something we can date.
  const dated = reviewIsCurrent(collection.reviewedAt, now);
  return {
    en: {
      title: dated
        ? `${collection.titlePrefix} in ${COLLECTION_YEAR} — Nevarro`
        : `${collection.titlePrefix} — Nevarro`,
      description: `${count} newsletters worth subscribing to, each with a reason it made the list. ${collection.intro.split('. ')[0]}.`,
    },
  };
}

export function CollectionPage() {
  const { slug } = useParams<{ slug: string }>();
  const collection = COLLECTIONS.find((c) => c.slug === slug);
  const published = collection ? publishableCollections().includes(collection) : false;

  // A collection that cannot be filled is not a page. Better a 404 than a
  // "best of" headline over three entries.
  if (!collection || !published) return <NotFoundPage />;
  return <CollectionBody key={collection.slug} collection={collection} />;
}

function CollectionBody({ collection }: { collection: Collection }) {
  const entries = collectionEntries(collection);
  usePageMeta(collectionMeta(collection, entries.length), collectionPath(collection.slug));

  const reasonFor = (slug: string) => collection.entries.find((e) => e.slug === slug)?.reason ?? '';

  return (
    <PublicChrome>
      <article className="mx-auto max-w-3xl px-6 pb-16 pt-10">
        <Breadcrumb
          trail={[{ label: 'Newsletters', to: directoryPath() }, { label: collection.heading }]}
        />

        <h1 className="mt-4 text-3xl font-semibold tracking-tight sm:text-4xl">
          {collection.heading}
        </h1>
        <p className="mt-3 text-lg text-[color:var(--text-muted)]">{collection.intro}</p>

        {/* How the list was built, above the list rather than in a footer.
            A reader deciding whether to trust a "best of" page decides it before
            reading the entries, so the method has to be where that decision
            happens — and it is the thing that separates this from a category
            sorted by an arbitrary field under a borrowed headline. */}
        <section
          aria-labelledby="how-we-chose"
          className="mt-6 rounded-xl border border-[color:var(--n-200)] bg-[color:var(--n-100)] px-5 py-4"
        >
          <h2
            id="how-we-chose"
            className="text-xs font-semibold uppercase tracking-wide text-[color:var(--text-muted)]"
          >
            How we chose these
          </h2>
          <p className="mt-2 text-sm text-[color:var(--n-900)]">{collection.method}</p>
        </section>

        <ol className="mt-10 space-y-8">
          {entries.map((p, i) => (
            <li key={p.slug}>
              <h2 className="text-xl font-semibold">
                <span className="mr-2 text-[color:var(--text-muted)]">{i + 1}.</span>
                <Link to={publicationPath(p.slug)} className="hover:underline">
                  {p.name}
                </Link>
              </h2>
              <p className="mt-1 text-sm text-[color:var(--text-muted)]">
                {p.description}
                {p.author ? <> · {p.author}</> : null}
              </p>
              {/* The reason this one is on THIS list, versus the others on it.
                  Without it the page is a category sort under a "best" headline,
                  which is the thin content this whole effort avoids. */}
              <p className="mt-3 leading-relaxed">{reasonFor(p.slug)}</p>
              <p className="mt-2 text-sm">
                <Link to={publicationPath(p.slug)} className="underline">
                  More about {p.name}
                </Link>
                {' · '}
                <Link to={categoryPath(p.category)} className="underline">
                  More {categoryLabel(p.category)} newsletters
                </Link>
              </p>
            </li>
          ))}
        </ol>

        <section className="mt-12 rounded-2xl border border-[color:var(--n-200)] p-4">
          <h2 className="text-base font-semibold">Reading more than one of these?</h2>
          <p className="mt-1 text-sm text-[color:var(--text-muted)]">
            Nevarro gives every newsletter you subscribe to a place of its own, out of your work
            inbox, in a reader built for long-form.
          </p>
          <Link
            to="/signup"
            className="mt-3 inline-block rounded-lg bg-[color:var(--accent)] px-5 text-sm font-semibold text-[color:var(--n-50)]"
          >
            Get started
          </Link>
        </section>

        <nav className="mt-10 text-sm">
          <h2 className="font-semibold">Other lists</h2>
          <ul className="mt-2 space-y-1">
            {publishableCollections()
              .filter((c) => c.slug !== collection.slug)
              .map((c) => (
                <li key={c.slug}>
                  <Link to={collectionPath(c.slug)} className="underline">
                    {c.heading}
                  </Link>
                </li>
              ))}
            <li>
              <Link to={directoryPath()} className="underline">
                The full newsletter directory
              </Link>
            </li>
          </ul>
        </nav>
      </article>
    </PublicChrome>
  );
}

/** Re-exported so the pre-render table and the sitemap read one definition. */
export { bySlug };
