import { describe, expect, it } from 'vitest';
import { ApiError } from '@nevarro/api-client';
import { summaryErrorMessage } from '../src/lib/reader/summary-error';

/**
 * The sentence the reader actually gets when a summary fails.
 *
 * All three summary surfaces used to collapse everything that wasn't a 503 into
 * "Couldn't generate a summary right now" — a sentence that invites a retry. For
 * a credential the provider rejected, the retry fails identically every time, so
 * the copy quietly converted a misconfiguration into what looked like a flaky
 * backend. A `GEMINI_API_KEY` holding a token for another service lived behind
 * that message.
 */
const err = (status: number, body?: unknown) => new ApiError(status, `HTTP ${status}`, body);

describe('summaryErrorMessage', () => {
  it('says "not configured" when there is no credential', () => {
    expect(summaryErrorMessage(err(503, { error: 'NotConfigured' }))).toMatch(/configured/i);
  });

  it('does not blame a transient failure when the key was rejected', () => {
    const message = summaryErrorMessage(err(503, { error: 'CredentialRejected' }));
    expect(message).toMatch(/key/i);
    // The load-bearing half: it must not suggest trying again, and must not
    // claim the feature simply isn't set up yet — someone did set it up, wrong.
    expect(message).not.toMatch(/try again|right now|yet/i);
  });

  it('distinguishes the two 503s from each other', () => {
    expect(summaryErrorMessage(err(503, { error: 'NotConfigured' }))).not.toBe(
      summaryErrorMessage(err(503, { error: 'CredentialRejected' })),
    );
  });

  it('invites a retry only when retrying could work', () => {
    expect(summaryErrorMessage(err(429, { error: 'RateLimited' }))).toMatch(/again/i);
    expect(summaryErrorMessage(err(504, { error: 'Timeout' }))).toMatch(/again/i);
  });

  /**
   * An older API build answers 503 with no `error` field at all. Falling through
   * to the generic failure there would regress the one case that always worked.
   */
  it('still reads a bare 503 as not-configured', () => {
    expect(summaryErrorMessage(err(503))).toMatch(/configured/i);
    expect(summaryErrorMessage(err(503, 'not json at all'))).toMatch(/configured/i);
  });

  it('falls back to the generic message for an unexpected failure', () => {
    expect(summaryErrorMessage(err(500))).toMatch(/couldn’t generate/i);
    expect(summaryErrorMessage(new Error('network died'))).toMatch(/couldn’t generate/i);
    expect(summaryErrorMessage(undefined)).toMatch(/couldn’t generate/i);
  });
});
