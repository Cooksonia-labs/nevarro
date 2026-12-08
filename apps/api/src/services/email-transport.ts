import type { Config } from '../config.js';

/**
 * Outbound email abstraction. Everything that sends mail (share invites,
 * digests, transactional notices) goes through an EmailTransport so the
 * call sites never learn whether Postmark, a log line, or a test spy is
 * on the other end. Swap the binding in `selectEmailTransport`.
 */
export interface EmailMessage {
  to: string;
  from?: string;
  subject: string;
  html: string;
  /** Plain-text alternative. Recommended for deliverability. */
  text?: string;
  /** Reply-To so recipients can answer a human, not the no-reply box. */
  replyTo?: string;
  /** Per-message stream override; defaults to the configured stream. */
  messageStream?: string;
  /** Extra headers, e.g. `List-Unsubscribe` / `List-Unsubscribe-Post`. */
  headers?: Record<string, string>;
  /** Postmark metadata, echoed back on delivery/bounce webhooks. */
  metadata?: Record<string, string>;
}

export interface EmailTransport {
  send(message: EmailMessage): Promise<void>;
  /**
   * Whether this transport actually delivers mail.
   *
   * `false` for the logging stub, which resolves successfully having sent
   * nothing. Callers whose whole purpose is delivery — password reset above
   * all — must check this rather than trusting a resolved `send()`: telling
   * someone "a reset link is on its way" when no mail exists leaves them
   * locked out with nothing to report.
   */
  readonly delivers: boolean;
}

/**
 * Minimal logger surface shared by Fastify's `app.log` and the worker's
 * pino logger, so transports don't couple to either concrete type.
 */
export interface EmailLogger {
  info(obj: unknown, msg?: string): void;
  warn(obj: unknown, msg?: string): void;
  error(obj: unknown, msg?: string): void;
}

/**
 * No-op transport that records the would-be delivery and returns success.
 * The default until POSTMARK_SERVER_TOKEN is configured, so local dev and
 * tests never send real mail.
 */
export function createLoggingEmailTransport(logger: EmailLogger): EmailTransport {
  return {
    delivers: false,
    async send(message) {
      logger.info(
        {
          to: message.to,
          from: message.from,
          subject: message.subject,
          replyTo: message.replyTo,
          bytes: message.html.length,
        },
        'email transport (logging stub) — would send; set POSTMARK_SERVER_TOKEN to go live',
      );
    },
  };
}

const POSTMARK_ENDPOINT = 'https://api.postmarkapp.com/email';

/** Postmark returns this when the recipient is on its suppression list. */
export const POSTMARK_INACTIVE_RECIPIENT_CODE = 406;

export class PostmarkSendError extends Error {
  constructor(
    message: string,
    readonly errorCode: number,
    readonly httpStatus: number,
  ) {
    super(message);
    this.name = 'PostmarkSendError';
  }

  /** True when Postmark refused because the address is suppressed/inactive. */
  get isInactiveRecipient(): boolean {
    return this.errorCode === POSTMARK_INACTIVE_RECIPIENT_CODE;
  }
}

export interface PostmarkTransportOptions {
  serverToken: string;
  /** Default From when a message omits one. */
  defaultFrom: string;
  /** Default message stream when a message omits one. */
  messageStream: string;
  logger: EmailLogger;
  /** Injectable for tests; defaults to global `fetch`. */
  fetchImpl?: typeof fetch;
}

interface PostmarkResponseBody {
  ErrorCode?: number;
  Message?: string;
  MessageID?: string;
}

/**
 * Real transport. Posts to Postmark's `/email` endpoint via `fetch` (no SDK
 * dependency, matching the project's jose+fetch OAuth approach). Throws
 * `PostmarkSendError` on any non-zero ErrorCode or non-2xx response so the
 * caller (worker) can record + retry or suppress.
 */
export function createPostmarkEmailTransport(opts: PostmarkTransportOptions): EmailTransport {
  const fetchImpl = opts.fetchImpl ?? fetch;

  return {
    delivers: true,
    async send(message) {
      const body: Record<string, unknown> = {
        From: message.from ?? opts.defaultFrom,
        To: message.to,
        Subject: message.subject,
        HtmlBody: message.html,
        MessageStream: message.messageStream ?? opts.messageStream,
      };
      if (message.text) body.TextBody = message.text;
      if (message.replyTo) body.ReplyTo = message.replyTo;
      if (message.headers) {
        body.Headers = Object.entries(message.headers).map(([Name, Value]) => ({ Name, Value }));
      }
      if (message.metadata) body.Metadata = message.metadata;

      let res: Response;
      try {
        res = await fetchImpl(POSTMARK_ENDPOINT, {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            'X-Postmark-Server-Token': opts.serverToken,
          },
          body: JSON.stringify(body),
        });
      } catch (cause) {
        throw new PostmarkSendError(
          `Postmark request failed: ${cause instanceof Error ? cause.message : String(cause)}`,
          -1,
          0,
        );
      }

      const parsed = (await res.json().catch(() => ({}))) as PostmarkResponseBody;
      const errorCode = parsed.ErrorCode ?? 0;

      if (!res.ok || errorCode !== 0) {
        throw new PostmarkSendError(
          parsed.Message ?? `Postmark send failed with HTTP ${res.status}`,
          errorCode,
          res.status,
        );
      }

      opts.logger.info(
        { to: message.to, subject: message.subject, messageId: parsed.MessageID },
        'email sent via Postmark',
      );
    },
  };
}

/**
 * Picks the transport for the current environment: real Postmark when a
 * server token is set, otherwise the logging stub. Used by both the API
 * server and the worker so the choice is made in exactly one place.
 */
export function selectEmailTransport(config: Config, logger: EmailLogger): EmailTransport {
  if (config.POSTMARK_SERVER_TOKEN) {
    return createPostmarkEmailTransport({
      serverToken: config.POSTMARK_SERVER_TOKEN,
      defaultFrom: config.EMAIL_FROM_ADDRESS,
      messageStream: config.POSTMARK_MESSAGE_STREAM,
      logger,
    });
  }
  return createLoggingEmailTransport(logger);
}
