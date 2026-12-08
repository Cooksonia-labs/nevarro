import { GoogleSignInButton } from './GoogleSignInButton';
import { useCopy } from '../../lib/i18n/language';

interface SocialAuthButtonsProps {
  /** Drives the button labels ("Sign in with…" vs "Sign up with…"). */
  mode: 'login' | 'signup';
}

const COPY = {
  en: {
    or: 'or',
    provider: (mode: 'login' | 'signup', name: string) =>
      `${mode === 'login' ? 'Sign in' : 'Sign up'} with ${name}`,
  },
  fr: {
    or: 'ou',
    provider: (mode: 'login' | 'signup', name: string) =>
      `${mode === 'login' ? 'Se connecter' : 'S’inscrire'} avec ${name}`,
  },
};

/**
 * The "or" divider plus the third-party sign-in buttons, shared by /login and
 * /signup. Each button is a full-page redirect to its API route; the callback
 * sets the session cookie.
 *
 * Google only. Sign in with Apple was removed from the UI on 2026-08-16; the
 * `/auth/apple` route is deliberately left registered so anyone who already
 * signed up that way can still get in — an Apple-only account has no password
 * to fall back on, so dropping the backend too would lock them out silently.
 */
export function SocialAuthButtons({ mode }: SocialAuthButtonsProps) {
  const t = useCopy(COPY);
  return (
    <>
      <div className="flex items-center gap-3" aria-hidden="true">
        <span className="h-px flex-1 bg-[color:var(--n-200)]" />
        <span className="text-xs text-[color:var(--text-muted)]">{t.or}</span>
        <span className="h-px flex-1 bg-[color:var(--n-200)]" />
      </div>
      <div className="flex flex-col gap-3">
        <GoogleSignInButton label={t.provider(mode, 'Google')} />
      </div>
    </>
  );
}
