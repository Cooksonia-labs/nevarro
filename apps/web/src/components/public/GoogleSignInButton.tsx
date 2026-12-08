import { API_BASE } from '../../lib/config';

interface GoogleSignInButtonProps {
  /** Visible label — e.g. "Sign in with Google" or "Sign up with Google". */
  label: string;
}

/**
 * Outlined button that starts the server-side Google OAuth flow — a plain link
 * to the API's `/auth/google` (a full-page redirect), so the session cookie the
 * callback sets is picked up with no client-side token handling.
 */
export function GoogleSignInButton({ label }: GoogleSignInButtonProps) {
  return (
    <a
      href={`${API_BASE}/auth/google`}
      className="flex w-full items-center justify-center gap-2.5 rounded-md border border-[color:var(--n-300)] bg-[color:var(--n-50)] px-4 py-2 text-sm font-medium text-[color:var(--n-900)] transition-colors hover:bg-[color:var(--n-100)]"
    >
      <svg
        aria-hidden="true"
        focusable="false"
        width="18"
        height="18"
        viewBox="0 0 18 18"
        xmlns="http://www.w3.org/2000/svg"
      >
        <path
          fill="#4285F4"
          d="M17.64 9.205c0-.639-.057-1.252-.164-1.841H9v3.481h4.844a4.14 4.14 0 0 1-1.796 2.716v2.259h2.908c1.702-1.567 2.684-3.875 2.684-6.615Z"
        />
        <path
          fill="#34A853"
          d="M9 18c2.43 0 4.467-.806 5.956-2.18l-2.908-2.259c-.806.54-1.837.86-3.048.86-2.344 0-4.328-1.583-5.036-3.711H.957v2.332A8.997 8.997 0 0 0 9 18Z"
        />
        <path
          fill="#FBBC05"
          d="M3.964 10.71A5.41 5.41 0 0 1 3.682 9c0-.593.102-1.17.282-1.71V4.958H.957A8.996 8.996 0 0 0 0 9c0 1.452.348 2.827.957 4.042l3.007-2.332Z"
        />
        <path
          fill="#EA4335"
          d="M9 3.58c1.321 0 2.508.454 3.44 1.345l2.582-2.58C13.463.891 11.426 0 9 0A8.997 8.997 0 0 0 .957 4.958L3.964 7.29C4.672 5.163 6.656 3.58 9 3.58Z"
        />
      </svg>
      {label}
    </a>
  );
}
