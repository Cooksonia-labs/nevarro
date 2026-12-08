/**
 * Why an inbound delivery did not survive.
 *
 * Every rejection on the inbound path used to be a bare `reply.status(4xx)`:
 * no row, no log line, nothing. Mail that Cloudflare had already accepted
 * vanished between the Worker and the database, and the only externally
 * visible trace was a status code in a log Railway keeps for about an hour.
 * That is how a totally closed provider stayed invisible for weeks.
 *
 * So every drop point now names itself. One log message — `inbound rejected` —
 * with a `reason` from this union, so a single grep finds all of them and a
 * counter can be keyed on the cause rather than the status code. Several
 * distinct causes previously collapsed into one 401; they are split here
 * because "wrong token" and "no token configured at all" call for opposite
 * fixes.
 */

/**
 * A provider name for logging. `'unknown'` covers the case where no adapter
 * could be selected at all, which is itself a drop point worth naming.
 */
export type InboundProviderLabel = 'postmark' | 'mailgun' | 'ses' | 'cloudflare' | 'unknown';

export type InboundAuthOutcome =
  | 'ok'
  /** The provider's credential is unset in this environment — the path is closed. */
  | 'secret_unset'
  /** No token header / no signature fields on the request. */
  | 'credential_absent'
  /** A credential was presented and did not match. */
  | 'credential_mismatch'
  /** Mailgun: correctly signed, but the timestamp is outside the replay window. */
  | 'replay_window'
  /** SES: authenticated, but the notification came from an unexpected topic. */
  | 'topic_mismatch'
  /** Mailgun/SES: the body an adapter must authenticate against is not an object. */
  | 'body_unusable';

/** Causes that live inside `normalize` — the message arrived but is not usable. */
export type InboundParseReason =
  | 'payload_schema_invalid'
  | 'sender_missing'
  | 'sns_message_not_json'
  | 'sns_content_missing'
  | 'body_not_raw_mime'
  | 'mime_parse_failed';

export type InboundRejectionReason =
  | 'provider_unrecognised'
  | 'rate_limited'
  | `auth_${Exclude<InboundAuthOutcome, 'ok'>}`
  | InboundParseReason;

/** Map an auth outcome onto its reason code. Never called with `'ok'`. */
export function authRejectionReason(
  outcome: Exclude<InboundAuthOutcome, 'ok'>,
): InboundRejectionReason {
  return `auth_${outcome}`;
}

/**
 * Thrown by `InboundAdapter.normalize` instead of returning null.
 *
 * A null cannot carry a cause, which is exactly why the mailparser failure at
 * the bottom of the Cloudflare and SES adapters was invisible: the error was
 * caught, discarded, and reported to the caller as an indistinguishable 400.
 */
export class InboundParseError extends Error {
  readonly reason: InboundParseReason;
  readonly detail: string | undefined;

  constructor(reason: InboundParseReason, options?: { cause?: unknown; detail?: string }) {
    super(`Inbound payload rejected: ${reason}`, options?.cause ? { cause: options.cause } : {});
    this.name = 'InboundParseError';
    this.reason = reason;
    this.detail = options?.detail ?? (options?.cause ? String(options.cause) : undefined);
  }
}

/** Keep a free-text diagnostic short enough to be safe in a log and a JSON column. */
export const MAX_REJECTION_DETAIL_CHARS = 200;

export function truncateDetail(value: string | undefined): string | undefined {
  if (!value) return undefined;
  return value.slice(0, MAX_REJECTION_DETAIL_CHARS);
}
