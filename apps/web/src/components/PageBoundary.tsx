import { Component, type ErrorInfo, type ReactNode } from 'react';
import { ErrorState } from '@nevarro/ui';

interface State {
  error: Error | null;
}

interface Props {
  children: ReactNode;
  /**
   * What to render instead of the children once they've thrown. Defaults to the
   * full-page `ErrorState`, which is right for a route and wrong for ambient
   * chrome — pass `null` for the global widgets mounted beside the router in
   * `main.tsx`, so a broken widget costs the user that widget and nothing else.
   */
  fallback?: ReactNode;
}

/**
 * Page-level error boundary. Wraps every protected + public route in
 * `router.tsx` so a runtime crash never reaches a white screen — the
 * user sees the friendly ErrorState fallback with a Reload button.
 *
 * It also wraps the handful of widgets `main.tsx` mounts *outside* the router
 * (with `fallback={null}`). Those render above every route-level boundary, so
 * until this was added any throw in one of them unmounted the entire app —
 * which is exactly how the listen mini-player's `<Link>` white-screened the
 * reader on the first press of Listen.
 *
 * Capture point: `componentDidCatch` calls `window.nevarroSentryCapture`
 * if present. The runtime hook (`apps/web/src/lib/sentry.ts`) keeps
 * the Sentry SDK out of the bundle for now; once Sentry is wired,
 * that helper attaches to `window` and the captures flow through.
 *
 * **The fallback copy must not promise that a report was sent.** Nothing calls
 * `registerSentryCapture` today, so `window.nevarroSentryCapture` is always
 * undefined and the only branch left is a DEV-gated `console.error` — this
 * told users "We logged it and the team will take a look" for as long as that
 * has been true. When the helper gains a caller, the copy can change back.
 */
export class PageBoundary extends Component<Props, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    const capture = (
      window as unknown as {
        nevarroSentryCapture?: (e: Error, info: ErrorInfo) => void;
      }
    ).nevarroSentryCapture;
    if (capture) {
      try {
        capture(error, info);
      } catch {
        /* swallow — never let the capture hook itself crash */
      }
    } else if (typeof console !== 'undefined' && import.meta.env.DEV) {
      console.error('[PageBoundary] uncaught', error, info);
    }
  }

  handleReload = (): void => {
    window.location.reload();
  };

  override render(): ReactNode {
    if (this.state.error) {
      if ('fallback' in this.props) return this.props.fallback;
      return (
        <main className="mx-auto flex min-h-[60vh] max-w-2xl items-center justify-center p-6">
          <ErrorState
            description="Something on this page stopped working. Reload to try again."
            cta={
              <button
                type="button"
                onClick={this.handleReload}
                data-testid="page-boundary-reload"
                className="rounded border border-[color:var(--n-300)] bg-[color:var(--n-50)] px-3 py-1.5 text-sm font-medium text-[color:var(--n-900)] hover:bg-[color:var(--n-100)]"
              >
                Reload
              </button>
            }
          />
        </main>
      );
    }
    return this.props.children;
  }
}
