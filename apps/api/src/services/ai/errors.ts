/**
 * Provider-independent AI failures.
 *
 * A raw provider error must never reach a user: it names a vendor we're trying
 * not to be coupled to, and its message routinely carries the request body back
 * (prompts include the reader's own newsletter text). Providers translate their
 * own failures into one of these codes; routes and services branch on the code,
 * never on a status line or a vendor error class.
 *
 * Shaped like `AuthError` in `services/auth-service.ts`: one class, a `code`
 * discriminator, structured data as readonly constructor properties. A class per
 * code would give twenty classes for a union that is always switched over.
 */
import type { AIFeature, AIProviderName } from './types.js';

/**
 * - `configuration`      — provider selected but unusable: no credential, or not implemented yet.
 * - `unavailable`        — reached it, it failed (5xx, socket error, empty body).
 * - `authentication`     — credential rejected (401/403).
 * - `rate_limit`         — throttled (429).
 * - `timeout`            — request aborted on our own deadline.
 * - `malformed_response` — 2xx whose body isn't the shape the provider promised.
 * - `unsupported_provider` — `AI_PROVIDER` names a vendor with no implementation.
 */
export type AIErrorCode =
  | 'configuration'
  | 'unavailable'
  | 'authentication'
  | 'rate_limit'
  | 'timeout'
  | 'malformed_response'
  | 'unsupported_provider';

export interface AIErrorContext {
  provider?: AIProviderName | string;
  feature?: AIFeature;
  /** Upstream HTTP status, when the failure had one. Never surfaced to users. */
  status?: number;
  cause?: unknown;
}

export class AIError extends Error {
  readonly code: AIErrorCode;
  readonly provider: AIProviderName | string | undefined;
  readonly feature: AIFeature | undefined;
  readonly status: number | undefined;

  constructor(code: AIErrorCode, message: string, context: AIErrorContext = {}) {
    // `cause` rides the standard Error option so pino's serializer picks it up;
    // the rest are readonly fields because routes branch on them.
    super(message, context.cause === undefined ? undefined : { cause: context.cause });
    this.name = 'AIError';
    this.code = code;
    this.provider = context.provider;
    this.feature = context.feature;
    this.status = context.status;
  }
}

/**
 * The HTTP status an `AIError` should become, and whether it is the operator's
 * problem or a passing one.
 *
 * `AIError` used to carry no status at all, so `error.statusCode ?? 500` in the
 * error handler turned every one of these into a 500 — and the web client, which
 * only special-cases 503, said "Couldn't generate a summary right now" for all
 * of them. A rejected credential is not a transient glitch, and telling the
 * reader it might be is what let a wrong-vendor GEMINI_API_KEY look like a flaky
 * backend. `configuration` and `authentication` are both "an operator must fix
 * something", so both answer 503 and the body's `error` field distinguishes
 * them; the rest map to the status that describes what actually happened.
 */
export function statusForAIErrorCode(code: AIErrorCode): number {
  switch (code) {
    case 'configuration':
    case 'unsupported_provider':
    case 'authentication':
      return 503;
    case 'rate_limit':
      return 429;
    case 'timeout':
      return 504;
    case 'malformed_response':
      return 502;
    case 'unavailable':
      return 503;
  }
}

/**
 * Is retrying this failure capable of producing a different answer?
 *
 * Made explicit because getting it wrong is the whole defect: a message that
 * invites a retry ("try again shortly") attached to a dead credential is how a
 * misconfiguration passes for a flaky backend for weeks. Anything an operator
 * has to fix is `false` — the reader retrying cannot help, and telling them to
 * is worse than saying nothing.
 */
export const AI_RETRY_HINTS: Record<AIErrorCode, boolean> = {
  configuration: false,
  unsupported_provider: false,
  authentication: false,
  malformed_response: false,
  rate_limit: true,
  timeout: true,
  unavailable: true,
};

/**
 * What the reader is told. Kept beside `AI_RETRY_HINTS` on purpose: the message
 * and the question "would retrying help?" are the same decision, and a test
 * asserts they agree. Names no vendor — the reader has no provider to act on.
 */
export const AI_FAILURE_MESSAGES: Record<AIErrorCode, string> = {
  // "correctly" is load-bearing: this covers both a provider with no credential
  // and one whose credential the vendor rejected with a 400 (how Gemini reports
  // an invalid key). The route's own pre-flight check answers the genuinely
  // *absent* case before any call is made, so reaching here means something is
  // set and wrong. Operators get the precise cause from the boot guard in
  // `config.ts` and from `pnpm --filter @nevarro/api gemini:smoke`, not from this.
  configuration: 'AI summaries are not configured correctly.',
  unsupported_provider: 'AI summaries are not configured correctly.',
  authentication: 'AI is configured but its credential was rejected. Check the configured API key.',
  malformed_response: 'The AI service returned something unusable.',
  rate_limit: 'Too many AI requests right now. Try again shortly.',
  timeout: 'The summary took too long to generate. Try again.',
  unavailable: 'The AI service is unavailable right now. Try again shortly.',
};

/**
 * The stable, vendor-free token the API puts in an error body's `error` field.
 *
 * Distinct from the status so a client can tell "no credential" from "the
 * credential was rejected" while both are 503.
 */
export function publicNameForAIErrorCode(code: AIErrorCode): string {
  switch (code) {
    case 'configuration':
    case 'unsupported_provider':
      return 'NotConfigured';
    case 'authentication':
      return 'CredentialRejected';
    case 'rate_limit':
      return 'RateLimited';
    case 'timeout':
      return 'Timeout';
    case 'malformed_response':
      return 'BadUpstreamResponse';
    case 'unavailable':
      return 'Unavailable';
  }
}

/**
 * Map an upstream HTTP status onto a code.
 *
 * Split out so every provider classifies identically — "429 means rate_limit"
 * is a property of the layer, not of one vendor's client.
 *
 * **400 is `configuration`, not `unavailable`.** Gemini answers an invalid API
 * key with `400 INVALID_ARGUMENT` rather than a 401 — verified live against
 * `generativelanguage.googleapis.com` with a well-formed but dead key, which
 * produced exactly `summary failed: 400`. Falling through to `unavailable` told
 * the reader "the AI service is unavailable right now, try again shortly" about
 * a credential that will never work, however many times they retry. More
 * generally a 400 from a provider is never the reader's doing and never
 * transient: the request shape is our own fixed code, so either it or the
 * credential is wrong, and both need an operator rather than a retry.
 */
export function errorCodeForStatus(status: number): AIErrorCode {
  if (status === 401 || status === 403) return 'authentication';
  if (status === 400) return 'configuration';
  if (status === 429) return 'rate_limit';
  if (status === 408 || status === 504) return 'timeout';
  return 'unavailable';
}

/**
 * Did this rejection come from an `AbortSignal` firing?
 *
 * `AbortSignal.timeout()` rejects with a `DOMException` named `TimeoutError`,
 * while `AbortController.abort()` gives `AbortError`; undici surfaces either
 * with the name intact but not always as a `DOMException` instance, so this
 * checks the name rather than the constructor.
 */
export function isAbortError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const name = (err as { name?: unknown }).name;
  return name === 'AbortError' || name === 'TimeoutError';
}
