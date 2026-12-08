import * as Sentry from '@sentry/node';
import type { Config } from './config.js';

/**
 * Error reporting.
 *
 * `SENTRY_DSN` was parsed in config and read absolutely nowhere — `@sentry/node`
 * wasn't even a dependency — while GO-LIVE.md instructed you to create two
 * Sentry projects and set it. Doing that produced zero telemetry.
 *
 * No DSN means no initialisation and `captureError` is a no-op, so the API still
 * boots and runs unchanged without it.
 */
let initialised = false;

export function initObservability(config: Config): void {
  if (initialised || !config.SENTRY_DSN) return;
  Sentry.init({
    dsn: config.SENTRY_DSN,
    environment: config.NODE_ENV,
    // Errors only. Tracing samples every request and is a separate cost/volume
    // decision — turn it on deliberately, not as a side effect of wanting
    // stack traces.
    tracesSampleRate: 0,
    // Request bodies can carry passwords and session cookies.
    sendDefaultPii: false,
  });
  initialised = true;
}

/** Reports an error if Sentry is configured; otherwise does nothing. */
export function captureError(err: unknown, context?: Record<string, unknown>): void {
  if (!initialised) return;
  Sentry.captureException(err, context ? { extra: context } : undefined);
}

/** Tests only. */
export function resetObservabilityForTests(): void {
  initialised = false;
}
