/**
 * Provider-agnostic inbound email intake.
 *
 * Nevarro doesn't run a mail server — it receives mail through a provider's
 * inbound webhook. Which provider is an operational choice (deliverability,
 * pricing, region), and it shouldn't be a code choice. So each provider gets a
 * small adapter that does two things: verify the request really came from that
 * provider, and normalize its body into one internal shape.
 *
 * The internal shape is **Postmark's payload format**, deliberately. It's
 * already the format `parsePostmarkInbound`, the stored `RawInboundEmail.rawPayload`,
 * the `.eml` dev watcher and every ingestion test speak. Inventing a fourth,
 * neutral format would mean rewriting all of that to gain nothing — one of the
 * three has to be the lingua franca, and it may as well be the one already in
 * production.
 */

import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Config } from '../../config.js';
import { PostmarkInboundPayload } from '../../schemas/inbound.js';
import { safeCompareSecret } from '../../utils/webhook-token.js';
import { emlToPostmarkPayload } from './eml-to-payload.js';
import { InboundParseError, type InboundAuthOutcome } from './inbound-failures.js';
import {
  authFromProviderVerdicts,
  parseAuthenticationResults,
  UNKNOWN_AUTH,
  type InboundAuth,
} from './spoof-guard.js';

export type InboundProvider = 'postmark' | 'mailgun' | 'ses' | 'cloudflare';

export interface NormalizedInbound {
  provider: InboundProvider;
  /** Postmark-shaped payload — the canonical internal wire format. */
  payload: Record<string, unknown>;
  receivedAt: Date;
  /** SMTP envelope recipient (RCPT TO), the only reliable routing target. */
  envelopeRecipient: string | null;
  auth: InboundAuth;
}

/** The parts of the request an adapter is allowed to authenticate against. */
export interface InboundRequest {
  headers: Record<string, unknown>;
  query: Record<string, unknown>;
  body: unknown;
}

export interface InboundAdapter {
  readonly provider: InboundProvider;
  /**
   * Is this really from the provider? Never look at the body before this passes.
   *
   * The bar: a caller who controls the request body must not be able to satisfy
   * this. That rules out comparing against any body field — an identifier an
   * attacker can type is not a credential.
   *
   * Returns `'ok'` or the specific reason it failed, because the three ways a
   * Cloudflare relay can 401 — no secret configured, no header sent, wrong
   * value — call for three different fixes and used to be indistinguishable.
   *
   * The name is load-bearing. This was `verify(): boolean`, and widening a
   * boolean to a string union in place would have *inverted* every call site
   * that still read `if (!adapter.verify(...))`: every non-empty string is
   * truthy, so `!'secret_unset'` is false and a forged request would be
   * accepted. Renaming turns each stale call site into a compile error. Same
   * class of trap as `z.coerce.boolean()` making `"false"` true — see the
   * `COOKIE_SECURE` note in `config.ts`.
   */
  authenticate(request: InboundRequest, config: Config): InboundAuthOutcome;
  /**
   * Request -> canonical shape. Throws `InboundParseError` when the payload
   * isn't usable as mail; the reason carried on the error is what gets logged
   * and recorded. Async because SES and Cloudflare hand over raw MIME, which
   * `mailparser` parses asynchronously; the other two resolve immediately.
   *
   * Takes the whole request rather than just the body because a provider that
   * posts raw MIME has nowhere in the body to put the SMTP envelope —
   * Cloudflare sends it in headers. Reading it here is safe: `authenticate`
   * has already run, so the caller has proven they hold the shared secret.
   */
  normalize(request: InboundRequest): Promise<NormalizedInbound>;
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function headerValue(headers: Record<string, unknown>, name: string): string {
  const raw = headers[name.toLowerCase()];
  if (Array.isArray(raw)) return asString(raw[0]);
  return asString(raw);
}

function dateOrNow(raw: string): Date {
  if (!raw) return new Date();
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

/** Pull `Authentication-Results` out of a Postmark-shaped `Headers` array. */
function authFromPostmarkHeaders(payload: Record<string, unknown>): InboundAuth {
  const headers = payload.Headers;
  if (!Array.isArray(headers)) return UNKNOWN_AUTH;
  for (const entry of headers) {
    if (!entry || typeof entry !== 'object') continue;
    const name = asString((entry as Record<string, unknown>).Name).toLowerCase();
    if (name === 'authentication-results') {
      return parseAuthenticationResults(asString((entry as Record<string, unknown>).Value));
    }
  }
  return UNKNOWN_AUTH;
}

// --------------------------------------------------------------------------
// Postmark — the incumbent. Shared-secret header, body passes through as-is.
// --------------------------------------------------------------------------

export const POSTMARK_WEBHOOK_TOKEN_HEADER = 'x-postmark-webhook-token';

export const postmarkAdapter: InboundAdapter = {
  provider: 'postmark',

  authenticate({ headers }, config) {
    if (!config.POSTMARK_INBOUND_SECRET) return 'secret_unset';
    const provided = headerValue(headers, POSTMARK_WEBHOOK_TOKEN_HEADER);
    if (!provided) return 'credential_absent';
    return safeCompareSecret(provided, config.POSTMARK_INBOUND_SECRET)
      ? 'ok'
      : 'credential_mismatch';
  },

  async normalize({ body }) {
    const parsed = PostmarkInboundPayload.safeParse(body);
    if (!parsed.success) {
      throw new InboundParseError('payload_schema_invalid', {
        detail: parsed.error.issues[0]?.path.join('.') || 'unknown field',
      });
    }
    const payload = parsed.data as Record<string, unknown>;
    return {
      provider: 'postmark',
      payload,
      receivedAt: dateOrNow(asString(payload.Date)),
      envelopeRecipient: asString(payload.OriginalRecipient) || null,
      auth: authFromPostmarkHeaders(payload),
    };
  },
};

// --------------------------------------------------------------------------
// Mailgun — HMAC-signed form post, field names remapped onto the Postmark shape.
// --------------------------------------------------------------------------

/** Reject anything older than this so a captured request can't be replayed. */
const MAILGUN_REPLAY_WINDOW_SECONDS = 300;

export const mailgunAdapter: InboundAdapter = {
  provider: 'mailgun',

  authenticate({ body }, config) {
    const key = config.MAILGUN_SIGNING_KEY;
    if (!key) return 'secret_unset';
    if (!body || typeof body !== 'object') return 'body_unusable';

    const { timestamp, token, signature } = body as Record<string, unknown>;
    if (!asString(timestamp) || !asString(token) || !asString(signature)) {
      return 'credential_absent';
    }

    // A valid signature stays valid forever, so the timestamp is what actually
    // stops a replay. Mailgun signs it, hence checking it before the HMAC would
    // be pointless — but checking it at all is not.
    const age = Math.abs(Date.now() / 1000 - Number(timestamp));
    if (!Number.isFinite(age) || age > MAILGUN_REPLAY_WINDOW_SECONDS) return 'replay_window';

    const expected = createHmac('sha256', key)
      .update(`${asString(timestamp)}${asString(token)}`)
      .digest('hex');
    const provided = asString(signature);
    if (provided.length !== expected.length) return 'credential_mismatch';
    return timingSafeEqual(Buffer.from(provided, 'utf8'), Buffer.from(expected, 'utf8'))
      ? 'ok'
      : 'credential_mismatch';
  },

  async normalize({ body }) {
    if (!body || typeof body !== 'object') throw new InboundParseError('body_not_raw_mime');
    const form = body as Record<string, unknown>;

    const from = asString(form.from) || asString(form.sender);
    if (!from) throw new InboundParseError('sender_missing');

    // `message-headers` is a JSON array of [name, value] pairs.
    const headers: { Name: string; Value: string }[] = [];
    const rawHeaders = form['message-headers'];
    const pairs = typeof rawHeaders === 'string' ? safeJsonArray(rawHeaders) : rawHeaders;
    if (Array.isArray(pairs)) {
      for (const pair of pairs) {
        if (Array.isArray(pair) && pair.length >= 2) {
          headers.push({ Name: asString(pair[0]), Value: asString(pair[1]) });
        }
      }
    }

    const recipient = asString(form.recipient);
    const payload: Record<string, unknown> = {
      From: from,
      To: asString(form.To) || recipient,
      OriginalRecipient: recipient,
      Subject: asString(form.subject) || asString(form.Subject),
      HtmlBody: asString(form['body-html']),
      TextBody: asString(form['body-plain']),
      Date: asString(form.Date) || asString(form.timestamp),
      MessageID: asString(form['Message-Id']) || asString(form['message-id']),
      Headers: headers,
    };

    // Mailgun exposes its own SPF/DKIM verdicts as X- headers on the form.
    const auth = headers.some((h) => h.Name.toLowerCase() === 'authentication-results')
      ? authFromPostmarkHeaders(payload)
      : authFromProviderVerdicts({
          spf: asString(form['X-Mailgun-Spf']).toLowerCase() || undefined,
          dkim: asString(form['X-Mailgun-Dkim-Check-Result']).toLowerCase() || undefined,
        });

    return {
      provider: 'mailgun',
      payload,
      receivedAt: dateOrNow(asString(form.Date)),
      envelopeRecipient: recipient || null,
      auth,
    };
  },
};

function safeJsonArray(raw: string): unknown[] | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

// --------------------------------------------------------------------------
// SES — SNS envelope wrapping raw MIME. Reuses the .eml converter the dev
// watcher already relies on, which is exactly the same problem.
// --------------------------------------------------------------------------

export const sesAdapter: InboundAdapter = {
  provider: 'ses',

  authenticate({ query, body }, config) {
    const secret = config.SES_INBOUND_SECRET;
    // No secret configured means the SES path is closed, not open.
    if (!secret) return 'secret_unset';

    // The credential is a shared secret carried in the subscription URL:
    //   https://api.nevarroapp.com/api/email/inbound?provider=ses&token=…
    //
    // It has to live in the URL because SNS HTTP subscriptions cannot send
    // custom headers, and it must NOT be a body field: an SNS topic ARN is a
    // semi-public identifier (it appears in IAM policies, CloudFormation, logs)
    // and, more to the point, the caller writes the body. Authenticating on
    // `TopicArn` alone would mean anyone who learned the ARN could post forged
    // mail — and because this adapter reads its SPF/DKIM verdicts out of that
    // same body, they could mark it authenticated too.
    const provided = asString(query.token);
    if (!provided) return 'credential_absent';
    if (!safeCompareSecret(provided, secret)) return 'credential_mismatch';

    if (!body || typeof body !== 'object') return 'body_unusable';

    // Second factor, now that the caller has proven they hold the secret:
    // the notification must come from the topic we actually subscribed.
    const arn = config.SES_INBOUND_TOPIC_ARN;
    if (arn && asString((body as Record<string, unknown>).TopicArn) !== arn) {
      return 'topic_mismatch';
    }

    return 'ok';
  },

  async normalize({ body }) {
    if (!body || typeof body !== 'object') throw new InboundParseError('body_not_raw_mime');
    const envelope = body as Record<string, unknown>;

    const message = safeJsonObject(asString(envelope.Message));
    if (!message) throw new InboundParseError('sns_message_not_json');

    const content = asString(message.content);
    if (!content) throw new InboundParseError('sns_content_missing');

    // SES delivers raw MIME. `emlToPostmarkPayload` already converts exactly
    // that (it backs the dev `.eml` drop watcher), so SES is a real adapter
    // rather than a stub.
    let payload: Record<string, unknown>;
    try {
      payload = (await emlToPostmarkPayload(Buffer.from(content, 'base64'))) as Record<
        string,
        unknown
      >;
    } catch (cause) {
      throw new InboundParseError('mime_parse_failed', { cause });
    }

    const receipt =
      message.receipt && typeof message.receipt === 'object'
        ? (message.receipt as Record<string, unknown>)
        : {};
    const recipients = Array.isArray(receipt.recipients) ? receipt.recipients : [];
    const envelopeRecipient = asString(recipients[0]) || null;
    if (envelopeRecipient) payload.OriginalRecipient = envelopeRecipient;

    return {
      provider: 'ses',
      payload,
      receivedAt: dateOrNow(asString(message.timestamp) || asString(payload.Date)),
      envelopeRecipient,
      // SES's own verdicts are the cleanest signal of the three providers —
      // it evaluated SPF/DKIM/DMARC at delivery time and hands them over.
      auth: authFromProviderVerdicts({
        spf: verdictValue(receipt.spfVerdict),
        dkim: verdictValue(receipt.dkimVerdict),
        dmarc: verdictValue(receipt.dmarcVerdict),
      }),
    };
  },
};

function safeJsonObject(raw: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** SES verdicts arrive as `{ status: 'PASS' | 'FAIL' | 'GRAY' | … }`. */
function verdictValue(raw: unknown): string | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const status = asString((raw as Record<string, unknown>).status);
  return status ? status.toLowerCase() : undefined;
}

// --------------------------------------------------------------------------
// Cloudflare Email Workers — raw MIME on the wire, envelope in headers.
//
// The Worker (`services/email-worker`) is a transport relay: it POSTs the
// bytes Cloudflare received and nothing else. It deliberately does not resolve
// accounts or filter recipients, because under `INGEST_MODE=master` there is no
// per-user token in the recipient to filter on — see that repo's `src/index.ts`.
// --------------------------------------------------------------------------

export const CLOUDFLARE_INBOUND_TOKEN_HEADER = 'x-nevarro-inbound-token';
const CLOUDFLARE_ENVELOPE_TO_HEADER = 'x-nevarro-envelope-to';
const CLOUDFLARE_ENVELOPE_FROM_HEADER = 'x-nevarro-envelope-from';

export const cloudflareAdapter: InboundAdapter = {
  provider: 'cloudflare',

  authenticate({ headers }, config) {
    const secret = config.CLOUDFLARE_INBOUND_SECRET;
    // No secret configured means the Cloudflare path is closed, not open.
    if (!secret) return 'secret_unset';

    const provided = headerValue(headers, CLOUDFLARE_INBOUND_TOKEN_HEADER);
    if (!provided) return 'credential_absent';
    return safeCompareSecret(provided, secret) ? 'ok' : 'credential_mismatch';
  },

  async normalize({ headers, body }) {
    // The route installs a `message/rfc822` parser scoped to itself, so the
    // body arrives as the raw bytes rather than parsed JSON.
    if (!Buffer.isBuffer(body) || body.length === 0) {
      throw new InboundParseError('body_not_raw_mime');
    }

    let payload: Record<string, unknown>;
    try {
      payload = (await emlToPostmarkPayload(body)) as Record<string, unknown>;
    } catch (cause) {
      throw new InboundParseError('mime_parse_failed', { cause });
    }

    // `RCPT TO`, forwarded verbatim by the Worker. It is the only reliable
    // routing target: `To:` may be a list address, a bcc omits the recipient
    // entirely, and a per-source alias (`u-XXXX+stratechery@…`) appears
    // nowhere else. It is also half of the intake idempotency key, so losing
    // it would collapse a two-recipient fan-out onto one row.
    const envelopeRecipient = headerValue(headers, CLOUDFLARE_ENVELOPE_TO_HEADER) || null;
    if (envelopeRecipient) payload.OriginalRecipient = envelopeRecipient;

    // Envelope MAIL FROM, which survives where a `From:` header is absent or
    // malformed. Only used as a fallback — the header is what the rest of the
    // pipeline treats as the sender.
    if (!asString(payload.From)) {
      const envelopeSender = headerValue(headers, CLOUDFLARE_ENVELOPE_FROM_HEADER);
      if (envelopeSender) payload.From = envelopeSender;
    }

    return {
      provider: 'cloudflare',
      payload,
      receivedAt: dateOrNow(asString(payload.Date)),
      envelopeRecipient,
      // Cloudflare stamps `Authentication-Results` onto the message it hands
      // the Worker, and `emlToPostmarkPayload` preserves every header line, so
      // the verdicts come out of the MIME rather than a side channel.
      auth: authFromPostmarkHeaders(payload),
    };
  },
};

// --------------------------------------------------------------------------

const ADAPTERS: Record<InboundProvider, InboundAdapter> = {
  postmark: postmarkAdapter,
  mailgun: mailgunAdapter,
  ses: sesAdapter,
  cloudflare: cloudflareAdapter,
};

export interface InboundProviderStatus {
  provider: InboundProvider;
  /** Named in `INBOUND_PROVIDERS` — this deploy expects mail through it. */
  declared: boolean;
  /** Its credential is set, so the adapter can authenticate at all. */
  configured: boolean;
}

/**
 * Which inbound providers are open, and which are closed and why.
 *
 * `configured` is derived from the presence of a credential and nothing else —
 * never its value, never a prefix, never its length. Same rule as the Worker's
 * `/health`, which reports `tokenConfigured` and not the token.
 */
export function inboundProviderStatus(config: Config): InboundProviderStatus[] {
  const credentials: Record<InboundProvider, string | undefined> = {
    postmark: config.POSTMARK_INBOUND_SECRET,
    mailgun: config.MAILGUN_SIGNING_KEY,
    ses: config.SES_INBOUND_SECRET,
    cloudflare: config.CLOUDFLARE_INBOUND_SECRET,
  };
  const declared = new Set<string>(config.INBOUND_PROVIDERS);
  return (Object.keys(ADAPTERS) as InboundProvider[]).map((provider) => ({
    provider,
    declared: declared.has(provider),
    configured: Boolean(credentials[provider]),
  }));
}

/**
 * A best-effort envelope for a request that never made it through `normalize`.
 *
 * Only ever called *after* authentication, so reading the request here is
 * subject to the same rule the adapters follow. It exists so a rejection can
 * say which account the lost message was headed for without re-deriving each
 * provider's envelope convention at the call site.
 */
export function envelopeHintFor(
  adapter: InboundAdapter,
  { headers, body }: InboundRequest,
): { recipient: string | null; sender: string | null } {
  if (adapter.provider === 'cloudflare') {
    return {
      recipient: headerValue(headers, CLOUDFLARE_ENVELOPE_TO_HEADER) || null,
      sender: headerValue(headers, CLOUDFLARE_ENVELOPE_FROM_HEADER) || null,
    };
  }
  if (body && typeof body === 'object' && !Buffer.isBuffer(body)) {
    const shape = body as Record<string, unknown>;
    return {
      recipient: asString(shape.OriginalRecipient) || asString(shape.recipient) || null,
      sender: asString(shape.From) || asString(shape.from) || asString(shape.sender) || null,
    };
  }
  return { recipient: null, sender: null };
}

/**
 * Which adapter handles this request. An explicit `?provider=` wins — that's how
 * you configure a webhook and how you test one. Otherwise we sniff the shape,
 * which keeps the endpoint usable when a provider's console won't let you add a
 * query string.
 */
export function selectAdapter({ query, headers, body }: InboundRequest): InboundAdapter | null {
  const requested = asString(query.provider).toLowerCase();
  if (requested) return ADAPTERS[requested as InboundProvider] ?? null;

  if (headerValue(headers, POSTMARK_WEBHOOK_TOKEN_HEADER)) return postmarkAdapter;
  if (headerValue(headers, CLOUDFLARE_INBOUND_TOKEN_HEADER)) return cloudflareAdapter;
  if (body && typeof body === 'object') {
    const shape = body as Record<string, unknown>;
    if (asString(shape.Type) === 'Notification' && shape.TopicArn) return sesAdapter;
    if (shape.signature && shape.token && shape.timestamp) return mailgunAdapter;
    if (shape.MessageID || shape.FromFull) return postmarkAdapter;
  }
  return null;
}
