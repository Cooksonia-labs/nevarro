import Fastify from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// The collaborator, not the module under test: we assert what `error-handler`
// hands to Sentry, so `captureError` has to be observable.
const captureError = vi.fn();
vi.mock('../src/observability.js', () => ({
  captureError: (...args: unknown[]) => captureError(...args),
  initObservability: () => {},
  resetObservabilityForTests: () => {},
}));

const { registerErrorHandler } = await import('../src/plugins/error-handler.js');

/**
 * The SES inbound adapter authenticates on `?token=<SES_INBOUND_SECRET>`, so a
 * 5xx on an inbound delivery is precisely when the error path sees a URL with a
 * live credential in it. `logger.ts` scrubs it for pino; this asserts the Sentry
 * path does too, which it did not — the redaction held for whichever sink you
 * happened to look at.
 */
const SES_SECRET = 'ses-inbound-shared-secret-value';

async function appThatThrows(statusCode: number) {
  const app = Fastify();
  registerErrorHandler(app, { isProd: true });
  app.post('/api/email/inbound', async () => {
    const err = new Error('upstream exploded') as Error & { statusCode?: number };
    err.statusCode = statusCode;
    throw err;
  });
  return app;
}

describe('error handler → Sentry context', () => {
  beforeEach(() => captureError.mockClear());

  it('scrubs the credential out of the reported URL', async () => {
    const app = await appThatThrows(500);
    await app.inject({
      method: 'POST',
      url: `/api/email/inbound?provider=ses&token=${SES_SECRET}`,
    });

    expect(captureError).toHaveBeenCalledTimes(1);
    const context = captureError.mock.calls[0]![1] as { url: string };
    expect(context.url).not.toContain(SES_SECRET);
    expect(context.url).toContain('%5BREDACTED%5D');
    // The path and the non-secret params are why the report is worth having.
    expect(context.url).toContain('/api/email/inbound');
    expect(context.url).toContain('provider=ses');
    await app.close();
  });

  it('still reports the fields an on-call engineer needs', async () => {
    const app = await appThatThrows(500);
    await app.inject({ method: 'POST', url: '/api/email/inbound' });

    const context = captureError.mock.calls[0]![1] as Record<string, unknown>;
    expect(context).toMatchObject({ method: 'POST', url: '/api/email/inbound' });
    expect(context.reqId).toBeTruthy();
    await app.close();
  });

  it('does not report 4xx at all', async () => {
    const app = await appThatThrows(400);
    await app.inject({ method: 'POST', url: `/api/email/inbound?token=${SES_SECRET}` });
    expect(captureError).not.toHaveBeenCalled();
    await app.close();
  });
});
