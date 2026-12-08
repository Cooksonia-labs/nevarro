import { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ApiError } from '@nevarro/api-client';
import { useAuth, useSubscribe, useSubscribeToPublicStack } from '@nevarro/hooks';
import { Numeric } from '@nevarro/ui';
import { AuthShell } from '../components/public/AuthShell';
import { PasswordInput } from '../components/public/PasswordInput';
import { SocialAuthButtons } from '../components/public/SocialAuthButtons';
import { detectTimezone } from '../lib/timezone';
import { getStoredUtm } from '../lib/utm';
import { getStoredRef } from '../lib/referral';
import { getStoredLanding } from '../lib/attribution';
import { passwordStrength, type Strength } from '../lib/password-strength';
import { useCopy, useLanguage } from '../lib/i18n/language';
import { usePageMeta, type PageMeta } from '../lib/page-meta';
import { PRO_PLAN_PARAM } from '../lib/plan';
import { PAYWALL } from '../lib/paywall';
import { PLAN_PRICING } from './marketing/pricing.data';
import { readPendingPlan, storePendingPlan, type PendingPlan } from '../lib/pending-plan';
import {
  clearPendingSubscribe,
  readPendingSubscribe,
  type PendingSubscribe,
} from '../lib/discover/pending-subscribe';
import { clearPendingStack, readPendingStack } from '../lib/stacks/pending-stack';

const COPY = {
  en: {
    title: 'Create your Nevarro account',
    subtitle: 'Find newsletters worth reading, all in one place.',
    haveAccount: 'Already have an account?',
    logIn: 'Log in',
    email: 'Email',
    emailInvalid: 'Enter a valid email',
    password: 'Password',
    confirm: 'Confirm password',
    min8: 'At least 8 characters',
    mismatch: 'Passwords do not match',
    exists: 'An account with that email already exists',
    generic: 'Something went wrong creating your account',
    creating: 'Creating account…',
    create: 'Create account',
    agreePre: 'By signing up you agree to our ',
    terms: 'Terms',
    agreeAnd: ' and ',
    privacy: 'Privacy',
    pendingPre: 'You’re one step from subscribing to ',
    pendingSub: 'Create your account and it lands straight in your Nevarro inbox.',
    quizPre: 'Based on your quiz, you’re spending ',
    quizMid: ' on newsletters at ',
    quizSub: 'Create your account to see your exact numbers.',
    money: (s: string) => `$${s}`,
    perMonth: '/month',
    perRead: '/read',
    strengthLabel: 'Password strength:',
    strength: { weak: 'Weak', fair: 'Fair', strong: 'Strong' } as Record<Strength, string>,
  },
  fr: {
    title: 'Créez votre compte Nevarro',
    subtitle: 'Trouvez des infolettres qui valent la lecture, réunies au même endroit.',
    haveAccount: 'Vous avez déjà un compte?',
    logIn: 'Se connecter',
    email: 'Courriel',
    emailInvalid: 'Entrez un courriel valide',
    password: 'Mot de passe',
    confirm: 'Confirmez le mot de passe',
    min8: 'Au moins 8 caractères',
    mismatch: 'Les mots de passe ne correspondent pas',
    exists: 'Un compte existe déjà avec ce courriel',
    generic: 'Une erreur est survenue lors de la création de votre compte',
    creating: 'Création du compte…',
    create: 'Créer le compte',
    agreePre: 'En vous inscrivant, vous acceptez nos ',
    terms: 'Conditions',
    agreeAnd: ' et notre ',
    privacy: 'Politique de confidentialité',
    pendingPre: 'Vous êtes à un pas de vous abonner à ',
    pendingSub: 'Créez votre compte et elle arrivera directement dans votre boîte Nevarro.',
    quizPre: 'Selon votre quiz, vous dépensez ',
    quizMid: ' en infolettres, à ',
    quizSub: 'Créez votre compte pour voir vos chiffres exacts.',
    money: (s: string) => `${s} $`,
    perMonth: '/mois',
    perRead: '/lecture',
    strengthLabel: 'Robustesse du mot de passe :',
    strength: { weak: 'Faible', fair: 'Moyen', strong: 'Fort' } as Record<Strength, string>,
  },
};

type SignupCopy = (typeof COPY)['en'];

interface SignupValues {
  email: string;
  password: string;
  confirm: string;
}

export const META: Record<'en' | 'fr', PageMeta> = {
  en: {
    title: 'Sign up — Nevarro',
    description:
      "Create a free Nevarro account in under a minute. Find newsletters you'll actually read, and read them in one calm space that respects your attention.",
  },
  fr: {
    title: 'Créer un compte — Nevarro',
    description:
      'Créez un compte Nevarro gratuit en moins d’une minute. Trouvez des infolettres que vous lirez vraiment et lisez-les dans un espace calme qui respecte votre attention.',
  },
};

export function SignupPage() {
  usePageMeta(META, '/signup');
  const { signup } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const t = useCopy(COPY);
  const { lang } = useLanguage();
  const quizResult = readQuizResult(searchParams);
  const [submitError, setSubmitError] = useState<string | null>(null);
  // The landing demo's subscribe hand-off: ?subscribe=<id> plus the stashed
  // newsletter. Read once on mount — the intent shouldn't vanish mid-form if
  // another tab clears sessionStorage.
  const [pendingSubscribe] = useState<PendingSubscribe | null>(() => {
    const intent = readPendingSubscribe();
    return intent && intent.id === searchParams.get('subscribe') ? intent : null;
  });
  const subscribeMutation = useSubscribe();
  // Shared-stack hand-off: /stack/:token → /signup?stack=<token>. After signup
  // we subscribe the new account to the whole stack.
  const [pendingStackToken] = useState<string | null>(
    () => searchParams.get('stack') || readPendingStack(),
  );
  // Plan hand-off from the pricing cards: /signup?plan=pro. Stashed rather than
  // acted on — checkout after signup would be a guaranteed 503 today, and even
  // with Stripe live it asks for money before the account holds any data. The
  // plan block in Settings picks this up and offers to finish.
  //
  // Ignored entirely without a paywall: an old `?plan=pro` link must not tell a
  // new reader they are signing up for a paid plan that does not exist.
  const [pendingPlan] = useState<PendingPlan | null>(() => {
    if (!PAYWALL) return null;
    const wanted = searchParams.get('plan') === PRO_PLAN_PARAM ? 'pro' : readPendingPlan();
    if (wanted) storePendingPlan(wanted);
    return wanted;
  });
  const subscribeStack = useSubscribeToPublicStack(pendingStackToken ?? '');

  const schema = useMemo(
    () =>
      z
        .object({
          email: z.string().email(t.emailInvalid),
          password: z.string().min(8, t.min8).max(128),
          confirm: z.string().min(8, t.min8).max(128),
        })
        .refine((data) => data.password === data.confirm, {
          message: t.mismatch,
          path: ['confirm'],
        }),
    [t],
  );

  const {
    register,
    handleSubmit,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<SignupValues>({
    resolver: zodResolver(schema),
    defaultValues: { email: '', password: '', confirm: '' },
  });

  const password = watch('password');

  const onSubmit = handleSubmit(async ({ email, password }) => {
    setSubmitError(null);
    try {
      const utm = getStoredUtm();
      const ref = getStoredRef();
      const landing = getStoredLanding();
      await signup({
        email,
        password,
        timezone: detectTimezone(),
        // Carry the marketing-site language onto the profile — the app is
        // EN-only today, but the preference is ready when app i18n lands.
        locale: lang,
        ...(Object.keys(utm).length > 0 ? { metadata: utm } : {}),
        ...(ref ? { ref } : {}),
        ...landing,
      });
      // Finish the landing demo's subscribe with the fresh session — the same
      // single provisioned subscribe every other surface uses. Best-effort: a
      // hiccup here must never strand a brand-new account.
      //
      // This was a catalog-subscribe + inbox-materialize pair. The two could
      // disagree (the catalog half 404'd for anything outside the curated
      // catalog, which a live-web landing result always is), and neither
      // provisioned. One call now carries the metadata, records provisioning and
      // attempts the publisher signup.
      if (pendingSubscribe) {
        try {
          await subscribeMutation.mutateAsync({
            newsletterId: pendingSubscribe.id,
            name: pendingSubscribe.name,
            domain: pendingSubscribe.domain,
            ...(pendingSubscribe.signupUrl ? { signupUrl: pendingSubscribe.signupUrl } : {}),
            category: pendingSubscribe.category,
          });
        } catch {
          // They can re-subscribe in two clicks from onboarding's discovery.
        }
        clearPendingSubscribe();
      }
      // Finish a shared-stack subscribe with the fresh session — best-effort so
      // a hiccup never strands the new account.
      if (pendingStackToken) {
        try {
          await subscribeStack.mutateAsync();
        } catch {
          // They can open the stack link again and subscribe in one tap.
        }
        clearPendingStack();
      }
      navigate('/onboarding', { replace: true });
    } catch (err: unknown) {
      if (err instanceof ApiError && err.status === 409) {
        setSubmitError(t.exists);
      } else {
        setSubmitError(t.generic);
      }
    }
  });

  return (
    <AuthShell
      title={t.title}
      subtitle={t.subtitle}
      footer={
        <span>
          {t.haveAccount}{' '}
          <Link to="/login" className="font-medium text-[color:var(--accent)] hover:underline">
            {t.logIn}
          </Link>
        </span>
      }
    >
      {quizResult ? (
        <QuizResultBanner spend={quizResult.spend} costPerRead={quizResult.costPerRead} t={t} />
      ) : null}
      {pendingSubscribe ? <PendingSubscribeBanner name={pendingSubscribe.name} t={t} /> : null}
      {pendingPlan ? <PendingPlanBanner /> : null}
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        <Field
          label={t.email}
          error={errors.email?.message}
          input={
            <input
              type="email"
              autoComplete="email"
              {...register('email')}
              className="w-full rounded-md border border-[color:var(--n-300)] bg-[color:var(--n-50)] px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[color:var(--accent)]"
            />
          }
        />
        <Field
          label={t.password}
          error={errors.password?.message}
          input={<PasswordInput autoComplete="new-password" {...register('password')} />}
        />
        {password ? <PasswordStrengthMeter password={password} t={t} /> : null}
        <Field
          label={t.confirm}
          error={errors.confirm?.message}
          input={<PasswordInput autoComplete="new-password" {...register('confirm')} />}
        />
        {submitError ? (
          <p role="alert" className="text-sm text-[color:var(--danger)]">
            {submitError}
          </p>
        ) : null}
        <button
          type="submit"
          disabled={isSubmitting}
          className="rounded-md bg-[color:var(--accent)] px-4 py-2 text-sm font-medium text-[color:var(--n-50)] hover:opacity-95 disabled:opacity-60"
        >
          {isSubmitting ? t.creating : t.create}
        </button>

        <SocialAuthButtons mode="signup" />

        <p className="text-[11px] text-[color:var(--text-muted)]">
          {t.agreePre}
          <Link to="/terms" className="underline hover:text-[color:var(--n-900)]">
            {t.terms}
          </Link>
          {t.agreeAnd}
          <Link to="/privacy" className="underline hover:text-[color:var(--n-900)]">
            {t.privacy}
          </Link>
          .
        </p>
      </form>
    </AuthShell>
  );
}

/**
 * Hand-off from the landing search demo: the visitor picked a newsletter while
 * logged out; creating the account finishes that subscription automatically.
 */
/**
 * Not translated, unlike the rest of this page: it only ever renders for
 * someone arriving from a plan card, and the prices come straight from
 * PLAN_PRICING so they cannot drift from the cards they just clicked.
 */
function PendingPlanBanner() {
  return (
    <div className="mb-6 rounded-xl border border-[color:var(--accent)] bg-[color:var(--n-100)] px-4 py-3">
      <p className="text-sm text-[color:var(--n-900)]">
        You're signing up for <strong className="font-semibold">Pro</strong> — $
        {PLAN_PRICING.paid.monthly}/month, or ${PLAN_PRICING.paid.annual}/month billed yearly.
      </p>
      <p className="mt-1 text-sm text-[color:var(--text-muted)]">
        Create your account first — we'll set up billing right after, and nothing is charged until
        you do.
      </p>
    </div>
  );
}

function PendingSubscribeBanner({ name, t }: { name: string; t: SignupCopy }) {
  return (
    <div className="mb-6 rounded-xl border border-[color:var(--material-border)] bg-[color:var(--n-100)] px-4 py-3">
      <p className="text-sm text-[color:var(--n-900)]">
        {t.pendingPre}
        <strong className="font-semibold">{name}</strong>.
      </p>
      <p className="mt-1 text-sm text-[color:var(--text-muted)]">{t.pendingSub}</p>
    </div>
  );
}

interface QuizResultParams {
  spend: number;
  costPerRead: number;
}

/**
 * Read the quiz hand-off params (`?from=quiz&spend=X&cpr=Y`) and return the
 * figures only when they're trustworthy: the visit came from the quiz and both
 * numbers parse to something positive. Anything else → null, so the banner
 * simply doesn't render. (`Number('')`/`Number(null)` are `0`, so missing
 * params fail the `> 0` guard; junk parses to `NaN` and fails `isFinite`.)
 */
function readQuizResult(params: URLSearchParams): QuizResultParams | null {
  if (params.get('from') !== 'quiz') return null;
  const spend = Number(params.get('spend'));
  const costPerRead = Number(params.get('cpr'));
  if (!Number.isFinite(spend) || spend <= 0) return null;
  if (!Number.isFinite(costPerRead) || costPerRead <= 0) return null;
  return { spend, costPerRead };
}

/**
 * Personalised hand-off from the spend quiz. Mirrors the quiz result's own
 * rounding — whole dollars for the monthly spend (the inputs are ranges, so
 * cents would be false precision), two places for the sub-dollar cost-per-read.
 */
function QuizResultBanner({ spend, costPerRead, t }: QuizResultParams & { t: SignupCopy }) {
  return (
    <div className="mb-6 rounded-xl border border-[color:var(--material-border)] bg-[color:var(--n-100)] px-4 py-3">
      <p className="text-sm text-[color:var(--n-900)]">
        {t.quizPre}
        <strong className="font-semibold">
          ~<Numeric>{t.money(String(Math.round(spend)))}</Numeric>
          {t.perMonth}
        </strong>
        {t.quizMid}
        <strong className="font-semibold">
          ~<Numeric>{t.money(costPerRead.toFixed(2))}</Numeric>
          {t.perRead}
        </strong>
        .
      </p>
      <p className="mt-1 text-sm text-[color:var(--text-muted)]">{t.quizSub}</p>
    </div>
  );
}

const STRENGTH_META: Record<Strength, { filled: number; barClass: string }> = {
  weak: { filled: 1, barClass: 'bg-[color:var(--danger)]' },
  fair: { filled: 2, barClass: 'bg-[color:var(--spend)]' },
  strong: { filled: 3, barClass: 'bg-[color:var(--success)]' },
};

/**
 * Slim 3-segment strength meter under the password field. The coloured bar is
 * decorative (aria-hidden) — the word beside it carries the meaning for screen
 * readers and colour-blind users, so strength never rides on colour alone.
 */
function PasswordStrengthMeter({ password, t }: { password: string; t: SignupCopy }) {
  const strength = passwordStrength(password);
  const { filled, barClass } = STRENGTH_META[strength];
  return (
    <div className="-mt-1">
      <div className="flex gap-1.5" aria-hidden="true">
        {[0, 1, 2].map((i) => (
          <span
            key={i}
            className={`h-1 flex-1 rounded-full ${i < filled ? barClass : 'bg-[color:var(--n-200)]'}`}
          />
        ))}
      </div>
      <p className="mt-1 text-xs text-[color:var(--text-muted)]">
        {t.strengthLabel}{' '}
        <span className="font-medium text-[color:var(--n-700)]">{t.strength[strength]}</span>
      </p>
    </div>
  );
}

function Field({
  label,
  input,
  error,
}: {
  label: string;
  input: React.ReactNode;
  error?: string | undefined;
}) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      <span className="font-medium text-[color:var(--n-700)]">{label}</span>
      {input}
      {error ? (
        <span role="alert" className="text-xs text-[color:var(--danger)]">
          {error}
        </span>
      ) : null}
    </label>
  );
}
