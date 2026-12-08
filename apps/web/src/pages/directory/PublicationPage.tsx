import { Link, useParams } from 'react-router-dom';
import {
  bySlug,
  EDITORIAL,
  isIndexable,
  isRealCategory,
  relatedTo,
  listableCategories,
} from '@nevarro/catalog';
import { useOptionalAuth } from '@nevarro/hooks';
import { PublicChrome } from '../../components/public/PublicChrome';
import { NotFoundPage } from '../NotFound';
import { usePageMeta } from '../../lib/page-meta';
import { categoryPath, directoryPath, publicationPath } from '../../lib/directory';
import { categoryLabel, publicationMeta } from './directory.meta';
import { NewsletterLogo } from '../../components/inbox/NewsletterLogo';
import {
  BackToDirectory,
  Breadcrumb,
  NotIndexedNote,
  PublisherNotice,
} from '../../components/directory/DirectoryBits';

/**
 * The CTA at the foot of a publication page — signup for a visitor, the way home
 * for a reader who already has an account.
 */
function ProductCta() {
  const auth = useOptionalAuth();
  if (auth?.isAuthenticated) {
    return (
      <Link
        to="/home?space=discover"
        className="inline-flex min-h-[44px] items-center rounded-xl bg-[color:var(--accent)] px-5 text-sm font-semibold text-[color:var(--n-50)] transition-opacity hover:opacity-90"
      >
        Back to Nevarro
      </Link>
    );
  }
  return (
    <Link
      to="/signup"
      className="inline-flex min-h-[44px] items-center rounded-xl bg-[color:var(--accent)] px-5 text-sm font-semibold text-[color:var(--n-50)] transition-opacity hover:opacity-90"
    >
      Keep newsletters like this in one inbox
    </Link>
  );
}

/**
 * One publication.
 *
 * WHAT THIS PAGE MAY SAY, AND WHAT IT MAY NOT
 * ───────────────────────────────────────────
 * Everything here is a public claim about someone else's business, so the page
 * renders only fields the catalog is willing to stand behind:
 *
 *   name, description, category, region, author, founded  — hand-curated
 *   editorial                                             — hand-written
 *   related publications                                  — curated graph
 *
 * It renders NO readership count, NO price, NO rating or review, and NO cadence
 * or reading time. Those are absent from `@nevarro/catalog` on purpose and the
 * catalog tests fail if they reappear; this page could not show them if it
 * tried. `subscribers` in particular is 237/237 populated in the search seed and
 * is a hand-typed integer with no source — fine for ranking, not for printing.
 */
export function PublicationPage() {
  const { slug } = useParams<{ slug: string }>();
  const publication = slug ? bySlug(slug) : undefined;

  // A slug that is not in the catalog is a 404, not an empty page. Reusing
  // NotFoundPage keeps one 404 in the app rather than a second, thinner one.
  if (!publication) return <NotFoundPage />;

  const p = publication;
  const indexable = isIndexable(p);
  const editorial = EDITORIAL[p.slug]?.editorial;
  const related = relatedTo(p);
  const hasCategoryPage = listableCategories().includes(p.category);

  return (
    <PublicationPageBody
      key={p.slug}
      publication={p}
      indexable={indexable}
      editorial={editorial}
      related={related}
      hasCategoryPage={hasCategoryPage}
    />
  );
}

function PublicationPageBody({
  publication: p,
  indexable,
  editorial,
  related,
  hasCategoryPage,
}: {
  publication: NonNullable<ReturnType<typeof bySlug>>;
  indexable: boolean;
  editorial: string | undefined;
  related: ReturnType<typeof relatedTo>;
  hasCategoryPage: boolean;
}) {
  // A page that claims no canonical is one we are not asking anyone to index.
  usePageMeta(publicationMeta(p), indexable ? publicationPath(p.slug) : undefined);

  // Measured-and-dead => no link. Never-measured (crawler-found) => still link.
  const linkOut = p.signupUrlResolves || p.signupUrlVerdict === 'UNMEASURED';

  return (
    <PublicChrome>
      <article className="mx-auto max-w-3xl px-6 pb-20 pt-12 sm:pt-16">
        <BackToDirectory />
        <Breadcrumb
          trail={[
            { label: 'Newsletters', to: directoryPath() },
            ...(hasCategoryPage
              ? [{ label: categoryLabel(p.category), to: categoryPath(p.category) }]
              : []),
            { label: p.name },
          ]}
        />

        <div className="mt-5 flex items-center gap-4">
          <span className="shrink-0">
            <NewsletterLogo domain={p.domain} name={p.name} size={64} />
          </span>
          <h1 className="text-balance text-3xl font-semibold leading-[1.1] tracking-tight text-[color:var(--n-900)] sm:text-4xl">
            {p.name}
          </h1>
        </div>
        <p className="mt-5 text-balance text-lg leading-relaxed text-[color:var(--text-muted)]">
          {p.description}
        </p>

        <dl className="mt-7 flex flex-wrap gap-x-10 gap-y-4 rounded-2xl border border-[color:var(--n-200)] bg-[color:var(--n-50)] p-5 text-sm">
          {/* Omitted rather than printed as "Uncategorized" — a definition list
              whose first term reads "Category: Uncategorized" is telling the
              reader what we failed to work out, not something about the
              publication. */}
          {isRealCategory(p.category) ? (
            <div>
              <dt className="text-xs uppercase tracking-wide text-[color:var(--text-muted)]">
                Category
              </dt>
              <dd className="mt-0.5 font-medium text-[color:var(--n-900)]">
                {hasCategoryPage ? (
                  <Link to={categoryPath(p.category)} className="hover:underline">
                    {categoryLabel(p.category)}
                  </Link>
                ) : (
                  categoryLabel(p.category)
                )}
              </dd>
            </div>
          ) : null}
          {p.author ? (
            <div>
              <dt className="text-xs uppercase tracking-wide text-[color:var(--text-muted)]">
                Written by
              </dt>
              <dd className="mt-0.5 font-medium text-[color:var(--n-900)]">{p.author}</dd>
            </div>
          ) : null}
          {p.founded ? (
            <div>
              <dt className="text-xs uppercase tracking-wide text-[color:var(--text-muted)]">
                Publishing since
              </dt>
              <dd className="mt-0.5 font-medium text-[color:var(--n-900)]">{p.founded}</dd>
            </div>
          ) : null}
          <div>
            <dt className="text-xs uppercase tracking-wide text-[color:var(--text-muted)]">
              Region
            </dt>
            <dd className="mt-0.5 font-medium text-[color:var(--n-900)]">{p.region}</dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-wide text-[color:var(--text-muted)]">
              Published at
            </dt>
            <dd className="mt-0.5 font-medium text-[color:var(--n-900)]">{p.domain}</dd>
          </div>
        </dl>

        {editorial ? (
          <section className="mt-8">
            <h2 className="text-xl font-semibold text-[color:var(--n-900)]">What it covers</h2>
            <p className="mt-3 text-base leading-relaxed text-[color:var(--n-700)]">{editorial}</p>
          </section>
        ) : null}

        <section className="mt-8 flex flex-wrap gap-3">
          {/* A link we MEASURED as dead is not offered. Nine publications in the
              curated set 404 or fail to fetch; sending a reader to a broken page
              on a publisher's own site is a false claim about their business,
              and it is false whether or not the page is indexed — so the check
              is here on the rendered page, not only in the indexing rule.
              `UNMEASURED` (crawler-found) is a different case and still links:
              the domain is where the crawler observed the publication, which is
              exactly what the link says. */}
          {linkOut ? (
            <a
              href={p.signupUrl}
              rel="nofollow noopener"
              target="_blank"
              className="inline-flex min-h-[44px] items-center rounded-xl border border-[color:var(--n-300)] bg-[color:var(--n-50)] px-5 text-sm font-medium text-[color:var(--n-900)] transition-colors hover:bg-[color:var(--n-100)]"
            >
              Read {p.name} at {p.domain}
            </a>
          ) : (
            <p className="inline-flex min-h-[44px] items-center rounded-xl border border-dashed border-[color:var(--n-300)] px-5 text-sm text-[color:var(--text-muted)]">
              We could not reach {p.domain} when we last checked, so we are not sending you there.
            </p>
          )}
          {/* The route deeper into the product. Signup, not a paywall — the
              reader arrived looking for a publication, so the offer is the thing
              that helps them read it, not a pitch.

              Unless they already have it. Discover now links here, so a
              signed-in reader can arrive from inside the app and be pitched the
              product they are currently using — which reads as the page not
              knowing who it is talking to. They get the way back instead.

              Safe under pre-render: `entry-prerender.tsx` mounts `AuthProvider`
              and seeds `authQueryKey()` with `null`, the same "settled, signed
              out" seam `Home.tsx` depends on, so the emitted bytes always carry
              the signup CTA and only a hydrated session changes it.
              `useOptionalAuth` rather than `useAuth` because this page also
              renders in tests with no provider above it. */}
          <ProductCta />
        </section>

        {related.length > 0 ? (
          <section className="mt-10">
            <h2 className="text-xl font-semibold text-[color:var(--n-900)]">Related newsletters</h2>
            <ul className="mt-4 space-y-3">
              {related.map((r) => (
                <li key={r.slug} className="flex items-start gap-3">
                  <span className="shrink-0">
                    <NewsletterLogo domain={r.domain} name={r.name} size={32} />
                  </span>
                  <span className="min-w-0">
                    <Link
                      to={publicationPath(r.slug)}
                      className="font-semibold text-[color:var(--n-900)] hover:underline"
                    >
                      {r.name}
                    </Link>
                    <span className="block text-sm leading-relaxed text-[color:var(--text-muted)]">
                      {r.description}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <PublisherNotice publication={p} />
        {indexable ? null : <NotIndexedNote />}
      </article>
    </PublicChrome>
  );
}
