import { ApiError } from '@nevarro/api-client';

/**
 * Reader-facing copy for a failed AI summary.
 *
 * Both summary surfaces — the reader overlay's Summarize tool and the inbox
 * preview's Listen button — used to collapse everything that wasn't a 503 into
 * "Couldn't generate a summary right now." That sentence invites a retry, so it
 * is the wrong thing to say about a credential the provider rejected: the retry
 * fails identically, forever, and nobody learns that a key is wrong. A
 * wrong-vendor `GEMINI_API_KEY` hid behind exactly that message.
 *
 * The server now distinguishes these in the body's `error` field (see
 * `publicNameForAIErrorCode` in the API), so read that rather than inferring
 * from the status — `NotConfigured` and `CredentialRejected` are both 503
 * because both need an operator, but only one of them means "someone typed the
 * wrong secret".
 */
export function summaryErrorMessage(err: unknown): string {
  if (!(err instanceof ApiError)) return 'Couldn’t generate a summary right now.';

  const code = errorCodeOf(err);
  switch (code) {
    case 'NotConfigured':
      return 'AI summaries aren’t configured yet.';
    case 'CredentialRejected':
      return 'AI summaries aren’t set up correctly — the API key was rejected.';
    case 'RateLimited':
      return 'Too many requests right now. Try again in a moment.';
    case 'Timeout':
      return 'That took too long to summarize. Try again.';
    default:
      // A 503 with no recognisable code is still the "not configured" shape —
      // older API builds answered that way and carried no `error` field.
      return err.status === 503
        ? 'AI summaries aren’t configured yet.'
        : 'Couldn’t generate a summary right now.';
  }
}

/** The API's stable error token, if the body carried one. */
function errorCodeOf(err: ApiError): string | null {
  const body: unknown = err.body;
  if (typeof body !== 'object' || body === null) return null;
  const code = (body as { error?: unknown }).error;
  return typeof code === 'string' ? code : null;
}
