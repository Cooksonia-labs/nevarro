import type { LoggerOptions } from 'pino';
import type { Config } from './config.js';

/** Query params whose values are credentials and must never reach a log. */
const SECRET_QUERY_PARAMS = ['token', 'secret', 'key', 'signature'];

export function scrubUrl(url: string | undefined): string | undefined {
  if (!url || !url.includes('?')) return url;
  const [path, query] = url.split('?', 2);
  const params = new URLSearchParams(query);
  let touched = false;
  for (const name of SECRET_QUERY_PARAMS) {
    if (params.has(name)) {
      params.set(name, '[REDACTED]');
      touched = true;
    }
  }
  return touched ? `${path}?${params.toString()}` : url;
}

export function createLoggerOptions(config: Pick<Config, 'NODE_ENV'>): LoggerOptions {
  const isDev = config.NODE_ENV === 'development';

  const options: LoggerOptions = {
    level: isDev ? 'debug' : 'info',
    redact: {
      paths: ['req.headers.authorization', 'req.headers.cookie'],
      remove: false,
    },
    serializers: {
      /**
       * Strip credential-bearing query params from the logged URL.
       *
       * The SES inbound adapter authenticates on a `?token=` query param
       * (`inbound-adapters.ts`), and Fastify logs `req.url` on every request —
       * so the webhook's shared secret was written to the log on each delivery
       * and again on every error. Header/cookie redaction never covered it,
       * because the credential is in the URL.
       *
       * Rewriting the value rather than redacting `req.url` outright: the path
       * and the remaining params are what make request logs worth having, and
       * dropping all of them to hide one param trades an ops tool for a
       * one-line fix.
       */
      req(request: {
        method?: string;
        url?: string;
        host?: string;
        ip?: string;
        socket?: { remotePort?: number };
      }) {
        // Return the same shape Fastify's default serializer does, with the
        // url scrubbed — NEVER `{...request}`. Spreading a Fastify Request
        // walks its getters and drags in `raw`, `socket` and `server`, which
        // is a large circular object rebuilt on every logged request. That is
        // the hot path for every request the API serves.
        return {
          method: request.method,
          url: scrubUrl(request.url),
          host: request.host,
          remoteAddress: request.ip,
          remotePort: request.socket?.remotePort,
        };
      },
    },
  };

  if (isDev) {
    options.transport = {
      target: 'pino-pretty',
      options: {
        colorize: true,
        translateTime: 'SYS:HH:MM:ss.l',
        ignore: 'pid,hostname',
      },
    };
  }

  return options;
}
