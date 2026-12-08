import { useEffect, useRef, type ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '@nevarro/hooks';
import { useSecurityCheck } from '../lib/security/security-check';
import { currentPathFor } from '../lib/safe-redirect';

export function ProtectedRoute({ children }: { children: ReactNode }) {
  const { isAuthenticated, isLoading } = useAuth();
  const { begin, complete } = useSecurityCheck();
  const location = useLocation();
  // Whether this mount has ever seen a live session. It separates the two ways
  // a reader ends up unauthenticated, which want opposite behaviour — see the
  // redirect below.
  const wasAuthenticated = useRef(false);
  if (isAuthenticated) wasAuthenticated.current = true;

  // The very first protected mount triggers a session bootstrap; surface it as
  // the full-screen "security check" gate (the space battle). React Query
  // caches `['auth','me']`, so later protected navigations don't re-fire this.
  useEffect(() => {
    if (isLoading) {
      begin();
    } else {
      // Celebrate only when the check actually passed; a logged-out visitor is
      // about to be bounced to /login, so dismiss quietly instead.
      complete({ victory: isAuthenticated });
    }
  }, [isLoading, isAuthenticated, begin, complete]);

  if (isLoading) {
    // The global SecurityCheckGate covers the screen while we verify.
    return null;
  }

  if (!isAuthenticated) {
    // Two different situations land here, and only one of them wants a return
    // path.
    //
    // **Interrupted** — arriving cold at a protected URL with no live session.
    // This is how a deep link is normally opened: the digest's "read this
    // edition", the extension's save toast, a shared reader link, clicked in a
    // mail client hours later. Without `next` the destination is lost and they
    // land on the default page instead of the thing they clicked.
    //
    // **Deliberate** — they were signed in on this page and signed out. Sending
    // them back to where they just chose to leave, on their next sign-in, is
    // both surprising and a small privacy leak: the URL they abandoned sits in
    // the address bar of a machine they may have just walked away from.
    //
    // `Login` re-validates whatever it receives; see `safeInternalPath`.
    if (wasAuthenticated.current) {
      return <Navigate to="/login" replace />;
    }
    const next = encodeURIComponent(currentPathFor(location));
    return <Navigate to={`/login?next=${next}`} replace />;
  }

  return <>{children}</>;
}
