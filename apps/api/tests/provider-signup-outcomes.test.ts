import { describe, expect, it, vi } from 'vitest';
import type { Config } from '../src/config.js';
import { attemptProviderSignup } from '../src/services/subscriptions/provider-signup.js';

/**
 * The bridge has to carry the split, not flatten it.
 *
 * `normalizeOutcome` is module-private and stays that way — these drive
 * `attemptProviderSignup` with a stub fetch instead, so they assert the value
 * that actually reaches the policy rather than the shape of a helper. A helper
 * test would keep passing if the call site stopped using it.
 *
 * The default branch is the one that bites: an unrecognised wire value becomes
 * `unavailable`, which the policy reads as "the search service told us nothing".
 * If `no_handler` fell through to it, a working service would look unreachable
 * and every no-handler publisher would be misreported as an outage.
 */

const config = {
  SEARCH_SERVICE_URL: 'https://search.test',
  JWT_SECRET: 'x'.repeat(64),
} as unknown as Config;

function respondWith(signupStatus: unknown): typeof fetch {
  return vi.fn(
    async () =>
      new Response(JSON.stringify({ signupStatus, signupUrl: 'https://pub.example/subscribe' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
  ) as unknown as typeof fetch;
}

const input = {
  userId: 'user-1',
  newsletterId: 'pub.example',
  name: 'A Publication',
  domain: 'pub.example',
};

describe('attemptProviderSignup — outcome mapping', () => {
  it.each([
    ['subscribed', 'subscribed'],
    ['signup_pending', 'signup_pending'],
    ['no_handler', 'no_handler'],
    ['attempt_failed', 'attempt_failed'],
    ['failed', 'failed'],
  ] as const)('carries %s through to the policy unchanged', async (wire, expected) => {
    const result = await attemptProviderSignup(
      { config, fetchImpl: respondWith(wire) },
      { ...input },
    );
    expect(result.outcome).toBe(expected);
    expect(result.signupUrl).toBe('https://pub.example/subscribe');
  });

  it('reports unavailable for a value it does not recognise', async () => {
    const result = await attemptProviderSignup(
      { config, fetchImpl: respondWith('something_new') },
      { ...input },
    );
    expect(result.outcome).toBe('unavailable');
  });

  it('keeps the signup URL on every outcome, so the handoff never disappears', async () => {
    // `attempt_signup` used to launder a real failure into `signup_pending`
    // partly to preserve the handoff link. The link does not come from the
    // outcome — it travels beside it — so reporting the failure honestly costs
    // the user nothing.
    for (const wire of ['no_handler', 'attempt_failed', 'failed'] as const) {
      const result = await attemptProviderSignup(
        { config, fetchImpl: respondWith(wire) },
        { ...input },
      );
      expect(result.signupUrl).toBe('https://pub.example/subscribe');
    }
  });

  it('is unavailable, not a thrown error, when no search service is configured', async () => {
    const result = await attemptProviderSignup(
      { config: {} as unknown as Config, fetchImpl: respondWith('subscribed') },
      { ...input },
    );
    expect(result).toEqual({ outcome: 'unavailable', signupUrl: null });
  });
});
