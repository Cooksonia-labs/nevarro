import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Link, useSearchParams } from 'react-router-dom';
import { ErrorState, Wordmark } from '@nevarro/ui';
import { BetaChip } from '../../components/BetaChip';
import { useJoinWaitlist } from '@nevarro/hooks';
import { getStoredUtm } from '../../lib/utm';
import { ProblemSection } from './sections';
import { useCopy } from '../../lib/i18n/language';

/**
 * People already on the waitlist. Pre-launch and honest — starts at 0 and is
 * bumped by hand as real signups land (no invented social proof).
 */
const WAITLIST_COUNT = 0;

const COPY = {
  en: {
    home: 'Nevarro home',
    h1: 'The average household spends $273/month on all subscriptions and guesses $86.',
    sub: 'Nevarro shows you exactly what your newsletters are costing you — per read.',
    emailLabel: 'Email address',
    emailInvalid: 'Enter a valid email',
    joining: 'Joining…',
    join: 'Join the waitlist',
    social: (count: number) =>
      count > 0
        ? `Join ${count.toLocaleString('en')} people already tracking their newsletter spend.`
        : 'Be among the first to track your newsletter spend.',
    serverError: 'We couldn’t reach the server. Please try again.',
    errorTitle: "Couldn't join the waitlist",
    retry: 'Try again',
    quizLink: 'Want to see exactly how much you’re spending? Take the 60-second quiz →',
    joined: "You're on the list. We'll email you when Nevarro is ready.",
    already: "You're already on the list — we'll be in touch.",
  },
  fr: {
    home: 'Accueil Nevarro',
    h1: 'Le ménage moyen dépense 273 $ par mois, tous abonnements confondus, et croit en dépenser 86 $.',
    sub: 'Nevarro vous montre exactement ce que vos infolettres vous coûtent — par lecture.',
    emailLabel: 'Adresse courriel',
    emailInvalid: 'Entrez un courriel valide',
    joining: 'Inscription…',
    join: 'Rejoindre la liste d’attente',
    social: (count: number) =>
      count > 0
        ? `Rejoignez ${count.toLocaleString('fr-CA')} personnes qui suivent déjà leurs dépenses d’infolettres.`
        : 'Soyez parmi les premiers à suivre vos dépenses d’infolettres.',
    serverError: 'Impossible de joindre le serveur. Veuillez réessayer.',
    errorTitle: 'Impossible de rejoindre la liste d’attente',
    retry: 'Réessayer',
    quizLink: 'Envie de voir exactement combien vous dépensez? Répondez au quiz de 60 secondes →',
    joined: 'Vous êtes sur la liste. Nous vous écrirons quand Nevarro sera prêt.',
    already: 'Vous êtes déjà sur la liste — nous vous tiendrons au courant.',
  },
};

interface WaitlistValues {
  email: string;
}

type Outcome = 'joined' | 'already';

/**
 * Single-purpose waitlist capture. No nav, no distractions — one job: collect
 * an email. Below the fold, the problem in real (cited) numbers and a link to
 * the spend quiz. `utm_source` from the query string rides along as attribution.
 */
export function WaitlistPage() {
  const joinWaitlist = useJoinWaitlist();
  const [searchParams] = useSearchParams();
  const source = searchParams.get('utm_source') ?? undefined;

  const t = useCopy(COPY);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [lastEmail, setLastEmail] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<WaitlistValues>({
    resolver: zodResolver(z.object({ email: z.string().email(t.emailInvalid) })),
    defaultValues: { email: '' },
  });

  async function join(email: string) {
    setSubmitError(null);
    setLastEmail(email);
    try {
      const utm = getStoredUtm();
      const { created } = await joinWaitlist.mutateAsync({
        email,
        ...(source ? { source } : {}),
        ...(Object.keys(utm).length > 0 ? { metadata: utm } : {}),
      });
      setOutcome(created ? 'joined' : 'already');
    } catch {
      setSubmitError(t.serverError);
    }
  }

  const onSubmit = handleSubmit(({ email }) => join(email));

  return (
    <div className="flex min-h-screen flex-col bg-[color:var(--n-50)] text-[color:var(--n-900)]">
      {/* Above the fold — single-purpose email capture, vertically centered. */}
      <section
        aria-labelledby="waitlist-heading"
        className="mx-auto flex min-h-screen w-full max-w-2xl flex-col items-center justify-center px-6 py-16 text-center"
      >
        {/* Chip outside the link so it doesn't join the mark's accessible name. */}
        <div className="flex items-center gap-2">
          <Link to="/" aria-label={t.home} className="flex items-center">
            <Wordmark size={24} />
          </Link>
          <BetaChip />
        </div>
        <h1
          id="waitlist-heading"
          className="mt-10 text-balance text-4xl font-semibold leading-[1.1] tracking-tight text-[color:var(--n-900)] sm:text-5xl"
        >
          {t.h1}
        </h1>
        <p className="mx-auto mt-5 max-w-xl text-balance text-lg text-[color:var(--text-muted)]">
          {t.sub}
        </p>

        {outcome ? (
          <Confirmation copy={outcome === 'joined' ? t.joined : t.already} />
        ) : (
          <form onSubmit={onSubmit} noValidate className="mt-9 w-full max-w-md">
            <div className="flex flex-col gap-3 sm:flex-row">
              <label htmlFor="waitlist-email" className="sr-only">
                {t.emailLabel}
              </label>
              <input
                id="waitlist-email"
                type="email"
                autoComplete="email"
                autoFocus
                placeholder="you@example.com"
                {...register('email')}
                className="w-full flex-1 rounded-full border border-[color:var(--n-300)] bg-[color:var(--n-50)] px-5 py-3 text-base focus:outline-none focus:ring-2 focus:ring-[color:var(--accent)]"
              />
              <button
                type="submit"
                disabled={isSubmitting}
                className="rounded-full bg-[color:var(--accent)] px-6 py-3 text-base font-medium text-[color:var(--n-50)] shadow-sm transition-opacity hover:opacity-95 disabled:opacity-60"
              >
                {isSubmitting ? t.joining : t.join}
              </button>
            </div>
            {errors.email ? (
              <p role="alert" className="mt-2 text-left text-sm text-[color:var(--danger)]">
                {errors.email.message}
              </p>
            ) : null}
            <p className="mt-5 text-sm text-[color:var(--text-muted)]">
              {t.social(WAITLIST_COUNT)}
            </p>
          </form>
        )}

        {submitError ? (
          <ErrorState
            className="mt-6 py-6"
            title={t.errorTitle}
            description={submitError}
            cta={
              <button
                type="button"
                onClick={() => {
                  if (lastEmail) void join(lastEmail);
                }}
                className="rounded-full bg-[color:var(--accent)] px-5 py-2.5 text-sm font-medium text-[color:var(--n-50)] hover:opacity-95"
              >
                {t.retry}
              </button>
            }
          />
        ) : null}
      </section>

      {/* Below the fold — the problem in real, cited numbers. */}
      <ProblemSection />

      <section className="mx-auto max-w-2xl px-6 pb-24 text-center">
        <Link
          to="/quiz"
          className="text-base font-medium text-[color:var(--accent)] hover:underline"
        >
          {t.quizLink}
        </Link>
      </section>
    </div>
  );
}

/** Post-submit confirmation — distinct copy for a fresh signup vs. a repeat. */
function Confirmation({ copy }: { copy: string }) {
  return (
    <div
      role="status"
      className="mt-9 w-full max-w-md rounded-2xl border border-[color:var(--material-border)] bg-[color:var(--n-100)] px-6 py-6"
    >
      <p className="text-base font-medium text-[color:var(--n-900)]">{copy}</p>
    </div>
  );
}
