import { describe, expect, it } from 'vitest';
import {
  AI_FAILURE_MESSAGES,
  AI_RETRY_HINTS,
  AIError,
  type AIErrorCode,
  errorCodeForStatus,
  publicNameForAIErrorCode,
  statusForAIErrorCode,
} from '../../src/services/ai/errors.js';

/**
 * What an AI failure looks like from outside the API.
 *
 * `AIError` carried no status, so `error.statusCode ?? 500` in the error handler
 * flattened every one of these into a 500 — and the web client, which only
 * special-cased 503, reported all of them as "Couldn't generate a summary right
 * now". That sentence invites a retry, which makes it the wrong thing to say
 * about a rejected credential: the retry fails identically every time and the
 * misconfiguration never gets diagnosed. A `GEMINI_API_KEY` holding a token for
 * a different service hid behind it.
 *
 * The distinction these assertions protect is therefore "an operator must fix
 * something" vs "try again later", and within the first group, "no credential"
 * vs "the credential was rejected".
 */
const ALL_CODES: AIErrorCode[] = [
  'configuration',
  'unavailable',
  'authentication',
  'rate_limit',
  'timeout',
  'malformed_response',
  'unsupported_provider',
];

describe('AI error status mapping', () => {
  it('maps every code to a status, with no fallthrough', () => {
    for (const code of ALL_CODES) {
      const status = statusForAIErrorCode(code);
      expect(status, code).toBeGreaterThanOrEqual(400);
      expect(status, code).toBeLessThan(600);
    }
  });

  it('never leaves an AI failure as a bare 500', () => {
    for (const code of ALL_CODES) {
      expect(statusForAIErrorCode(code), code).not.toBe(500);
    }
  });

  it('separates a rejected credential from an absent one', () => {
    // Both need an operator, so both are 503 — the body's token is what tells
    // them apart, and the client's copy depends on exactly that.
    expect(statusForAIErrorCode('configuration')).toBe(503);
    expect(statusForAIErrorCode('authentication')).toBe(503);
    expect(publicNameForAIErrorCode('configuration')).toBe('NotConfigured');
    expect(publicNameForAIErrorCode('authentication')).toBe('CredentialRejected');
  });

  it('reports transient failures as themselves', () => {
    expect(statusForAIErrorCode('rate_limit')).toBe(429);
    expect(statusForAIErrorCode('timeout')).toBe(504);
    expect(statusForAIErrorCode('malformed_response')).toBe(502);
  });

  it('gives every code a distinct, vendor-free public name', () => {
    const names = ALL_CODES.map(publicNameForAIErrorCode);
    for (const name of names) {
      expect(name).toMatch(/^[A-Za-z]+$/);
      expect(name.toLowerCase()).not.toMatch(/gemini|anthropic|claude|openai|google/);
    }
    // `configuration` and `unsupported_provider` deliberately share a name:
    // from outside, "no credential" and "no implementation" are one state.
    expect(new Set(names).size).toBe(ALL_CODES.length - 1);
  });

  /**
   * Gemini answers an invalid API key with `400 INVALID_ARGUMENT`, not a 401 —
   * verified live against `generativelanguage.googleapis.com` with a
   * well-formed but dead key, which produced `summary failed: 400`. While 400
   * mapped to `unavailable`, the reader was told the service was "unavailable
   * right now, try again shortly" about a credential that could never work.
   */
  it('does not call a 400 transient — it needs an operator, not a retry', () => {
    expect(errorCodeForStatus(400)).toBe('configuration');
    expect(statusForAIErrorCode(errorCodeForStatus(400))).toBe(503);
    expect(AI_RETRY_HINTS[errorCodeForStatus(400)]).toBe(false);
  });

  it('keeps the statuses that genuinely are transient', () => {
    expect(errorCodeForStatus(500)).toBe('unavailable');
    expect(errorCodeForStatus(502)).toBe('unavailable');
    expect(errorCodeForStatus(429)).toBe('rate_limit');
    expect(errorCodeForStatus(408)).toBe('timeout');
    expect(errorCodeForStatus(401)).toBe('authentication');
    expect(errorCodeForStatus(403)).toBe('authentication');
  });

  /**
   * The message and the retry hint are one decision, so they must not drift.
   * This is the assertion that would have caught the original defect: every
   * code's copy said something retry-shaped because every code was a 500.
   */
  it('only invites a retry where retrying is listed as useful', () => {
    for (const code of ALL_CODES) {
      const invitesRetry = /try again/i.test(AI_FAILURE_MESSAGES[code]);
      expect(invitesRetry, `${code}: "${AI_FAILURE_MESSAGES[code]}"`).toBe(AI_RETRY_HINTS[code]);
    }
  });

  it('names no vendor in anything the reader sees', () => {
    for (const code of ALL_CODES) {
      expect(AI_FAILURE_MESSAGES[code].toLowerCase()).not.toMatch(
        /gemini|anthropic|claude|openai|google/,
      );
    }
  });

  it('classifies an upstream rejection as authentication, not unavailable', () => {
    // Guards the path that produced the misleading 500: a wrong key means the
    // vendor answers 401/403, and that must not read as a flaky backend.
    const err = new AIError('authentication', 'credential rejected', { status: 401 });
    expect(statusForAIErrorCode(err.code)).toBe(503);
    expect(publicNameForAIErrorCode(err.code)).toBe('CredentialRejected');
  });
});
