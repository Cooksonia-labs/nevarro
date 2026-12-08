import type { FastifyError, FastifyInstance } from 'fastify';
import { ZodError } from 'zod';
import { captureError } from '../observability.js';
import { scrubUrl } from '../logger.js';

export interface ErrorHandlerOptions {
  isProd: boolean;
}

export function registerErrorHandler(app: FastifyInstance, opts: ErrorHandlerOptions): void {
  app.setErrorHandler<FastifyError>((error, request, reply) => {
    if (error instanceof ZodError) {
      request.log.warn({ reqId: request.id, issues: error.issues }, 'validation failed');
      return reply.status(400).send({
        error: 'Bad Request',
        message: 'Validation failed',
        issues: error.issues,
        reqId: request.id,
      });
    }

    const statusCode = error.statusCode ?? 500;

    if (statusCode >= 500) {
      request.log.error({ reqId: request.id, err: error }, 'request errored');
      // 5xx only: 4xx are the caller's problem and would drown the signal.
      // No-op unless SENTRY_DSN is set.
      //
      // `scrubUrl`, not `request.url`. The SES inbound adapter authenticates on
      // a `?token=` query param, so the raw URL carries SES_INBOUND_SECRET —
      // and a 5xx on an inbound delivery is exactly when this fires. Pino was
      // already covered (the `req` serializer in `logger.ts` scrubs it), but
      // this path bypasses the serializer entirely and shipped the secret
      // straight to a third-party error tracker. Same scrubbing on both, or
      // the redaction only holds for whichever sink you happened to check.
      captureError(error, {
        reqId: request.id,
        method: request.method,
        url: scrubUrl(request.url),
        userId: request.user?.id,
      });
    } else {
      request.log.warn({ reqId: request.id, err: error }, 'request errored');
    }

    const body: Record<string, unknown> = {
      error: statusCode >= 500 ? 'Internal Server Error' : error.message,
      statusCode,
      reqId: request.id,
    };

    if (!opts.isProd && statusCode >= 500) {
      body.stack = error.stack;
    }

    return reply.status(statusCode).send(body);
  });
}
