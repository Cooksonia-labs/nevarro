import type { ErrorInfo } from 'react';

/**
 * Tiny escape hatch so the page error boundary can capture without
 * importing Sentry directly. Once we wire @sentry/react, register the
 * SDK's captureException via this hook:
 *
 *   import * as Sentry from '@sentry/react';
 *   Sentry.init({ ... });
 *   registerSentryCapture((err, info) => {
 *     Sentry.captureException(err, { extra: { componentStack: info.componentStack } });
 *   });
 *
 * Until then, importing this module is a no-op — the boundary just
 * falls back to console.error in dev.
 */
export function registerSentryCapture(capture: (error: Error, info: ErrorInfo) => void): void {
  (window as unknown as { nevarroSentryCapture?: typeof capture }).nevarroSentryCapture = capture;
}
