import { Navigate } from 'react-router-dom';
import { useAuth } from '@nevarro/hooks';
import { LandingPage } from './marketing/Landing';

/**
 * Auth-aware home. Authenticated users get bounced to /home — the
 * reading-first Home that is now the primary surface (the classic
 * /inbox stays routable) — so they land in the product, not the
 * marketing page. Anyone else sees the Landing page.
 *
 * While auth is still resolving this renders Landing, NOT a spinner, and the
 * trade-off is deliberate. It used to show a small LoadingState so a signed-in
 * visitor never glimpsed the marketing page. That was the right call while `/`
 * was an empty shell; it is the wrong one now that `/` is pre-rendered. The
 * pre-rendered bytes ARE the landing page, and `main.tsx` mounts with
 * `createRoot` rather than `hydrateRoot`, so React discards that DOM and
 * rebuilds it — meaning a spinner here would paint a skeleton *over a fully
 * painted page*, then swap back. Every anonymous visitor would see a flash and
 * a layout shift, to spare signed-in visitors one round-trip on a URL they
 * rarely type. Essentially all traffic to `/` is anonymous.
 *
 * The pre-renderer asserts this: it fails the build if a `LoadingState` appears
 * in the emitted markup, so the seam that seeds "signed out" into the query
 * cache cannot silently stop working.
 */
export function HomePage() {
  const { isAuthenticated, isLoading } = useAuth();
  if (!isLoading && isAuthenticated) {
    return <Navigate to="/home" replace />;
  }
  return <LandingPage />;
}
