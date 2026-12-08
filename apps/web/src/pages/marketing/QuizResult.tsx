import { Link } from 'react-router-dom';
import { Numeric } from '@nevarro/ui';
import { AVERAGE_MONTHLY_SPEND, type QuizEstimate } from '../../lib/quiz';
import { useCopy } from '../../lib/i18n/language';

const COPY = {
  en: {
    h1: 'Your personalised breakdown',
    spendLabel: 'Your estimated newsletter spend',
    perMonth: '/month',
    cprLabel: 'Your estimated cost per read',
    money: (s: string) => `$${s}`,
    avgPre: 'For scale: the average U.S. household spends ',
    avgMid: '/month on all subscriptions. Your newsletters: ',
    avgPost: '.',
    cta: 'Track your real numbers with Nevarro — free',
  },
  fr: {
    h1: 'Votre bilan personnalisé',
    spendLabel: 'Vos dépenses estimées en infolettres',
    perMonth: '/mois',
    cprLabel: 'Votre coût estimé par lecture',
    money: (s: string) => `${s} $`,
    avgPre: 'Pour comparer : le ménage américain moyen dépense ',
    avgMid: ' par mois, tous abonnements confondus. Vos infolettres : ',
    avgPost: '.',
    cta: 'Suivez vos vrais chiffres avec Nevarro — gratuitement',
  },
};

const ZERO_COPY = {
  en: {
    h1: 'You’re not spending anything on newsletters yet',
    body: 'Nothing to cancel, nothing wasted — you’re ahead of most people. Start with Nevarro’s free tier: one calm inbox for the reading you already do, plus discovery to find newsletters actually worth your attention.',
    cta: 'Get Nevarro free',
    back: '← Back',
  },
  fr: {
    h1: 'Vous ne dépensez encore rien en infolettres',
    body: 'Rien à annuler, rien de gaspillé — vous avez une longueur d’avance. Commencez avec le forfait gratuit de Nevarro : une boîte de réception calme pour vos lectures, plus la découverte d’infolettres qui valent vraiment votre attention.',
    cta: 'Obtenir Nevarro gratuitement',
    back: '← Retour',
  },
};

/**
 * Result for "0 paid newsletters": there is no spend to break down, so the
 * dollar cards and the $273-average comparison would read as a bug. Instead:
 * acknowledge the clean slate and pitch the free tier (inbox + discovery).
 * Back returns to Question 1 so the answer can be revised.
 */
export function QuizZeroResult({ onBack }: { onBack: () => void }) {
  const t = useCopy(ZERO_COPY);

  return (
    <div className="w-full max-w-md text-center">
      <h1 className="text-balance text-2xl font-semibold tracking-tight text-[color:var(--n-900)] sm:text-3xl">
        {t.h1}
      </h1>

      <p className="mt-6 text-balance text-base text-[color:var(--n-700)]">{t.body}</p>

      <Link
        to="/signup?from=quiz"
        className="mt-8 inline-block rounded-full bg-[color:var(--accent)] px-7 py-3.5 text-base font-medium text-[color:var(--n-50)] shadow-sm transition-opacity hover:opacity-95"
      >
        {t.cta}
      </Link>

      <div>
        <button
          type="button"
          onClick={onBack}
          className="mt-6 text-sm font-medium text-[color:var(--text-muted)] hover:text-[color:var(--n-900)] hover:underline"
        >
          {t.back}
        </button>
      </div>
    </div>
  );
}

type QuizResultProps = QuizEstimate;

/**
 * The pay-off screen: the user's estimated spend and cost-per-read, anchored
 * against the cited average, then the single CTA into signup. Currency is
 * formatted here — spend rounded to whole dollars (the inputs are ranges, so
 * cents would be false precision), cost-per-read kept to two places because
 * it's often under a dollar.
 */
export function QuizResult({ monthlySpend, costPerRead }: QuizResultProps) {
  const spend = Math.round(monthlySpend);
  const t = useCopy(COPY);

  return (
    <div className="w-full max-w-md text-center">
      <h1 className="text-balance text-2xl font-semibold tracking-tight text-[color:var(--n-900)] sm:text-3xl">
        {t.h1}
      </h1>

      <div className="mt-8 rounded-3xl border border-[color:var(--material-border)] bg-[color:var(--n-100)] px-6 py-8">
        <p className="text-sm font-medium text-[color:var(--text-muted)]">{t.spendLabel}</p>
        <p className="mt-1 text-5xl font-semibold tracking-tight text-[color:var(--n-900)]">
          <Numeric>{t.money(String(spend))}</Numeric>
          <span className="text-2xl font-medium text-[color:var(--text-muted)]">{t.perMonth}</span>
        </p>

        <div className="mt-6 border-t border-[color:var(--material-border)] pt-6">
          <p className="text-sm font-medium text-[color:var(--text-muted)]">{t.cprLabel}</p>
          <p className="mt-1 text-3xl font-semibold tracking-tight text-[color:var(--spend)]">
            <Numeric>{t.money(costPerRead.toFixed(2))}</Numeric>
          </p>
        </div>
      </div>

      <p className="mt-6 text-balance text-base text-[color:var(--n-700)]">
        {t.avgPre}
        <Numeric>{t.money(String(AVERAGE_MONTHLY_SPEND))}</Numeric>
        {t.avgMid}
        <Numeric>{t.money(String(spend))}</Numeric>
        {t.avgPost}
      </p>

      <Link
        to={`/signup?from=quiz&spend=${spend}&cpr=${costPerRead.toFixed(2)}`}
        className="mt-8 inline-block rounded-full bg-[color:var(--accent)] px-7 py-3.5 text-base font-medium text-[color:var(--n-50)] shadow-sm transition-opacity hover:opacity-95"
      >
        {t.cta}
      </Link>
    </div>
  );
}
