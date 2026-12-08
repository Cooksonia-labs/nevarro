import { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '@nevarro/hooks';
import { AuthShell } from '../components/public/AuthShell';
import { PasswordInput } from '../components/public/PasswordInput';
import { SocialAuthButtons } from '../components/public/SocialAuthButtons';
import { useCopy } from '../lib/i18n/language';
import { usePageMeta, type PageMeta } from '../lib/page-meta';
import { safeInternalPath } from '../lib/safe-redirect';

export const META: Record<'en' | 'fr', PageMeta> = {
  en: {
    title: 'Log in — Nevarro',
    description:
      'Log in to your Nevarro account to catch up on your newsletters, keep your reading streak alive, and see what your subscriptions cost this month.',
  },
  fr: {
    title: 'Connexion — Nevarro',
    description:
      'Connectez-vous à votre compte Nevarro pour rattraper vos infolettres, garder votre série de lecture et voir ce que vos abonnements coûtent ce mois-ci.',
  },
};

const COPY = {
  en: {
    title: 'Log in to Nevarro',
    subtitle: 'Welcome back.',
    noAccount: 'No account?',
    signUp: 'Sign up',
    email: 'Email',
    emailInvalid: 'Enter a valid email',
    password: 'Password',
    passwordRequired: 'Password is required',
    remember: 'Keep me logged in',
    forgot: 'Forgot password?',
    invalid: 'Invalid email or password',
    submitting: 'Logging in…',
    submit: 'Log in',
  },
  fr: {
    title: 'Connexion à Nevarro',
    subtitle: 'Bon retour.',
    noAccount: 'Pas de compte?',
    signUp: 'Créer un compte',
    email: 'Courriel',
    emailInvalid: 'Entrez un courriel valide',
    password: 'Mot de passe',
    passwordRequired: 'Le mot de passe est requis',
    remember: 'Rester connecté',
    forgot: 'Mot de passe oublié?',
    invalid: 'Courriel ou mot de passe invalide',
    submitting: 'Connexion…',
    submit: 'Se connecter',
  },
};

interface LoginValues {
  email: string;
  password: string;
  rememberMe: boolean;
}

export function LoginPage() {
  usePageMeta(META, '/login');
  const { login } = useAuth();
  const navigate = useNavigate();
  const t = useCopy(COPY);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const schema = useMemo(
    () =>
      z.object({
        email: z.string().email(t.emailInvalid),
        password: z.string().min(1, t.passwordRequired),
        rememberMe: z.boolean(),
      }),
    [t],
  );

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginValues>({
    resolver: zodResolver(schema),
    defaultValues: { email: '', password: '', rememberMe: true },
  });
  const passwordField = register('password');
  const [searchParams] = useSearchParams();
  // `next` arrives in a URL anyone can send, so it is validated, never trusted.
  const next = safeInternalPath(searchParams.get('next'));

  const onSubmit = handleSubmit(async (values) => {
    setSubmitError(null);
    try {
      await login(values);
      navigate(next ?? '/', { replace: true });
    } catch {
      setSubmitError(t.invalid);
    }
  });

  return (
    <AuthShell
      title={t.title}
      subtitle={t.subtitle}
      footer={
        <span>
          {t.noAccount}{' '}
          <Link to="/signup" className="font-medium text-[color:var(--accent)] hover:underline">
            {t.signUp}
          </Link>
        </span>
      }
    >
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
          input={<PasswordInput autoComplete="current-password" {...passwordField} />}
        />
        <div className="flex items-center justify-between gap-3">
          <label className="flex items-center gap-2 text-sm text-[color:var(--n-700)]">
            <input
              type="checkbox"
              {...register('rememberMe')}
              className="h-4 w-4 rounded border-[color:var(--n-300)] text-[color:var(--accent)] focus:ring-2 focus:ring-[color:var(--accent)]"
            />
            {t.remember}
          </label>
          <Link
            to="/forgot-password"
            className="text-sm font-medium text-[color:var(--accent)] hover:underline"
          >
            {t.forgot}
          </Link>
        </div>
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
          {isSubmitting ? t.submitting : t.submit}
        </button>

        <SocialAuthButtons mode="login" />
      </form>
    </AuthShell>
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
