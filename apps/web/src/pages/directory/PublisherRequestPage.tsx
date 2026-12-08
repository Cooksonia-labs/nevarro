import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { bySlug } from '@nevarro/catalog';
import { PublicChrome } from '../../components/public/PublicChrome';
import { usePageMeta, type PageMeta } from '../../lib/page-meta';
import { API_BASE } from '../../lib/config';
import { directoryPath, publicationPath } from '../../lib/directory';

/**
 * The publisher opt-out form.
 *
 * Every publication page links here. It is a real form posting to a real
 * unauthenticated endpoint, not a `mailto:` — a publisher who has just found a
 * page about their business should not have to compose an email, and an address
 * in markup is an address that gets scraped.
 *
 * The page is deliberately NOT indexable. It is a form, it has nothing to read,
 * and its useful state is behind a query parameter naming a publication — which
 * would give search engines 237 near-identical URLs to crawl. It is reachable
 * from every publication page, which is where it is needed.
 */
export const META: Record<'en', PageMeta> = {
  en: {
    title: 'Correct or remove a newsletter listing — Nevarro',
    description:
      'Publishers: ask us to correct or remove your newsletter’s page in the Nevarro directory.',
  },
};

type Status = 'idle' | 'sending' | 'sent' | 'error';

export function PublisherRequestPage() {
  // No canonical: this page is not offered to search engines. See above.
  usePageMeta(META);

  const [params] = useSearchParams();
  const slug = params.get('publication') ?? '';
  const publication = slug ? bySlug(slug) : undefined;

  const [kind, setKind] = useState<'CORRECTION' | 'REMOVAL'>('CORRECTION');
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [status, setStatus] = useState<Status>('idle');

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setStatus('sending');
    try {
      const res = await fetch(`${API_BASE}/publisher-requests`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ publication: slug, kind, email, message }),
      });
      setStatus(res.ok ? 'sent' : 'error');
    } catch {
      setStatus('error');
    }
  }

  return (
    <PublicChrome>
      <div className="mx-auto max-w-2xl px-6 pb-16 pt-10">
        <h1 className="text-3xl font-semibold tracking-tight">Correct or remove a listing</h1>

        {publication ? (
          <p className="mt-3 text-[color:var(--text-muted)]">
            About{' '}
            <Link to={publicationPath(publication.slug)} className="font-medium underline">
              {publication.name}
            </Link>
            .
          </p>
        ) : (
          <p className="mt-3 text-[color:var(--text-muted)]">
            Tell us which newsletter this is about, and what needs changing.
          </p>
        )}

        <p className="mt-4 text-sm text-[color:var(--text-muted)]">
          Nevarro lists newsletters so readers can find them. Pages are compiled from public
          information. If something is wrong, or you would rather not be listed at all, we will fix
          or remove it — you do not need an account, and we do not ask you to justify a removal.
        </p>

        {status === 'sent' ? (
          <div className="mt-8 rounded-2xl border border-[color:var(--n-200)] p-4">
            <h2 className="font-semibold">Thank you — we have this.</h2>
            <p className="mt-2 text-sm text-[color:var(--text-muted)]">
              A person reads every one of these. We will reply to the address you gave us. If you
              asked for removal, the page comes down at our next deploy and the URL will return
              &ldquo;gone&rdquo; rather than redirecting somewhere else.
            </p>
            <Link to={directoryPath()} className="mt-3 inline-block text-sm underline">
              Back to the directory
            </Link>
          </div>
        ) : (
          <form onSubmit={submit} className="mt-8 space-y-5">
            {!publication && slug ? (
              <p className="rounded-lg border border-[color:var(--n-200)] p-3 text-sm">
                We could not find a listing called <code>{slug}</code>. Send this anyway and say
                which newsletter you mean.
              </p>
            ) : null}

            <fieldset>
              <legend className="text-sm font-medium">What do you need?</legend>
              <div className="mt-2 flex gap-4 text-sm">
                {(['CORRECTION', 'REMOVAL'] as const).map((k) => (
                  <label key={k} className="flex items-center gap-2">
                    <input
                      type="radio"
                      name="kind"
                      value={k}
                      checked={kind === k}
                      onChange={() => setKind(k)}
                    />
                    {k === 'CORRECTION' ? 'Correct something' : 'Remove the listing'}
                  </label>
                ))}
              </div>
            </fieldset>

            <label className="block text-sm">
              <span className="font-medium">Your email</span>
              <span className="ml-1 text-[color:var(--text-muted)]">
                — so we can reply. Never shown publicly.
              </span>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[color:var(--n-300)] px-3 py-2 dark:bg-transparent"
              />
            </label>

            <label className="block text-sm">
              <span className="font-medium">What should change?</span>
              <textarea
                required
                rows={5}
                maxLength={2000}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[color:var(--n-300)] px-3 py-2 dark:bg-transparent"
              />
            </label>

            {status === 'error' ? (
              <p role="alert" className="text-sm text-[color:var(--danger)]">
                That did not send. Try again in a moment — and if it keeps failing, the listing page
                has our details.
              </p>
            ) : null}

            <button
              type="submit"
              disabled={status === 'sending'}
              className="inline-flex min-h-[44px] items-center rounded-xl bg-[color:var(--accent)] px-5 text-sm font-semibold text-[color:var(--n-50)] transition-opacity hover:opacity-90 disabled:opacity-60"
            >
              {status === 'sending' ? 'Sending…' : 'Send request'}
            </button>
          </form>
        )}
      </div>
    </PublicChrome>
  );
}
