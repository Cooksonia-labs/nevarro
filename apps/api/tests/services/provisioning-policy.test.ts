import { describe, expect, it } from 'vitest';
import {
  canTransition,
  decideProvisioning,
  type ProvisioningInput,
} from '../../src/services/subscriptions/provisioning-policy.js';

/**
 * The policy is the whole point of the subscription engine, so it gets a truth
 * table rather than being inferred from integration tests.
 */
function input(overrides: Partial<ProvisioningInput> = {}): ProvisioningInput {
  return {
    deliverableIssues: 0,
    resolvedFeedUrl: null,
    providerOutcome: 'unavailable',
    signupUrl: null,
    platform: null,
    ...overrides,
  };
}

describe('decideProvisioning', () => {
  // A paid publication is a handoff by nature: only the reader can authorise
  // payment. These sit first because the ordering relative to the RSS
  // short-circuit and to the catch-all signup rule is the whole design.
  describe('a publication that charges money', () => {
    it('hands off rather than pointing at a form', () => {
      const decision = decideProvisioning(
        input({ paid: true, signupUrl: 'https://paywalled.test/subscribe' }),
      );
      expect(decision).toMatchObject({
        state: 'VERIFICATION_REQUIRED',
        reason: 'payment_required',
        verificationUrl: 'https://paywalled.test/subscribe',
      });
      expect(decision.detail).toContain('never take payment');
    });

    // The reason this rule exists. 8 of the 9 paid publications in the catalog
    // LOCATE a signup form from clean egress — a free-tier box beside the
    // paywall. The generic rule would call that "a quick verification step" and
    // lose the price entirely.
    it('is not mistaken for an ordinary verification step', () => {
      const decision = decideProvisioning(
        input({ paid: true, signupUrl: 'https://paywalled.test/subscribe' }),
      );
      expect(decision).not.toMatchObject({ reason: 'publisher_restriction' });
      expect(decision).not.toMatchObject({ reason: 'email_confirmation' });
    });

    it('hands off even with no signup url to send them to', () => {
      // Still not a FAILED row: the publication is fine, it just costs money.
      // `verificationUrl` is null and the UI has to cope, which is honest.
      const decision = decideProvisioning(input({ paid: true, signupUrl: null }));
      expect(decision).toMatchObject({
        state: 'VERIFICATION_REQUIRED',
        reason: 'payment_required',
        verificationUrl: null,
      });
    });

    // The RSS short-circuit is untouched by construction: it returns before
    // this rule is reached. A paid publication with a genuinely full-text
    // public feed is already delivering the real thing from a source the
    // publisher chose to make public.
    it('does not override readable editions from the publisher own feed', () => {
      const decision = decideProvisioning(input({ paid: true, deliverableIssues: 4 }));
      expect(decision).toMatchObject({ state: 'ACTIVE', via: 'rss' });
    });

    // This one DOES outrank a provider "subscribed", and the asymmetry with the
    // RSS rule above is deliberate.
    //
    // Rule 1 is evidence: editions are readable right now. A provider outcome
    // is a *claim* by an API, and on a paid publication the only thing that
    // claim can honestly mean is a free tier — nobody's card was charged.
    // Believing it would tell the reader they are subscribed to the thing they
    // tapped when they are not, which is precisely the harm this gate exists to
    // prevent, and they would not discover it for a week.
    //
    // The costs are asymmetric: a wrong handoff shows a price to someone who
    // already paid, and they dismiss it. A wrong ACTIVE is a lie with a delay
    // on it.
    it('outranks a provider that claims it already subscribed them', () => {
      const decision = decideProvisioning(
        input({ paid: true, providerOutcome: 'subscribed', signupUrl: 'https://x.test/s' }),
      );
      expect(decision).toMatchObject({
        state: 'VERIFICATION_REQUIRED',
        reason: 'payment_required',
      });
    });

    it('leaves a free publication on the ordinary path', () => {
      const decision = decideProvisioning(
        input({ paid: false, signupUrl: 'https://free.test/subscribe' }),
      );
      expect(decision).toMatchObject({ reason: 'publisher_restriction' });
    });

    it('treats an absent flag as free, because unknown is not paid', () => {
      const decision = decideProvisioning(input({ signupUrl: 'https://free.test/subscribe' }));
      expect(decision).toMatchObject({ reason: 'publisher_restriction' });
    });
  });

  it('is ACTIVE when the feed already put editions in the inbox', () => {
    const decision = decideProvisioning(
      input({ deliverableIssues: 3, resolvedFeedUrl: 'https://x.com/feed' }),
    );
    expect(decision).toMatchObject({ state: 'ACTIVE', via: 'rss' });
    expect(decision.detail).toContain('3 recent editions');
  });

  it('pluralises a single readable edition', () => {
    const decision = decideProvisioning(input({ deliverableIssues: 1 }));
    expect(decision.detail).toContain('1 recent edition from');
  });

  it('prefers readable editions over anything the provider said', () => {
    // Even a provider failure is irrelevant once there's something to read.
    const decision = decideProvisioning(
      input({
        deliverableIssues: 2,
        providerOutcome: 'failed',
        signupUrl: 'https://x.com/subscribe',
      }),
    );
    expect(decision.state).toBe('ACTIVE');
  });

  it('is ACTIVE via the API when the publisher confirmed the subscribe', () => {
    const decision = decideProvisioning(input({ providerOutcome: 'subscribed' }));
    expect(decision).toMatchObject({ state: 'ACTIVE', via: 'api' });
  });

  it('asks for verification when the provider left signup pending', () => {
    const decision = decideProvisioning(
      input({ providerOutcome: 'signup_pending', signupUrl: 'https://x.com/subscribe' }),
    );
    expect(decision).toMatchObject({
      state: 'VERIFICATION_REQUIRED',
      reason: 'email_confirmation',
      verificationUrl: 'https://x.com/subscribe',
    });
  });

  it('decides identically for signup_pending, no_handler and attempt_failed', () => {
    // The three-way split is for operators, not readers. Whatever went wrong,
    // what a user should do is the same — finish at the publisher — so the
    // decision must be byte-identical across all three, and this asserts that
    // rather than trusting three separately-written expectations to agree.
    //
    // It is also the guard on the split leaking: `isAwaitingUser` groups them,
    // and an outcome added to the union but forgotten there would change what a
    // reader sees, which is the one thing this change must not do.
    const decisions = (['signup_pending', 'no_handler', 'attempt_failed'] as const).map((o) =>
      decideProvisioning(input({ providerOutcome: o, signupUrl: 'https://x.com/subscribe' })),
    );

    expect(decisions[0]).toMatchObject({
      state: 'VERIFICATION_REQUIRED',
      reason: 'email_confirmation',
      verificationUrl: 'https://x.com/subscribe',
    });
    expect(decisions[1]).toEqual(decisions[0]);
    expect(decisions[2]).toEqual(decisions[0]);
  });

  it('still FAILS the three awaiting outcomes when there is nowhere to send the user', () => {
    // Without a signup URL there is no handoff to offer, so the honest answer is
    // still a failed setup — the new outcomes must not invent a destination.
    for (const providerOutcome of ['signup_pending', 'no_handler', 'attempt_failed'] as const) {
      expect(decideProvisioning(input({ providerOutcome }))).toMatchObject({
        state: 'FAILED',
        reason: 'no_public_signup',
      });
    }
  });

  it('treats known double-opt-in platforms as email confirmation', () => {
    for (const platform of ['substack', 'ghost', 'beehiiv', 'buttondown']) {
      const decision = decideProvisioning(
        input({ platform, signupUrl: 'https://x.com/subscribe' }),
      );
      expect(decision).toMatchObject({
        state: 'VERIFICATION_REQUIRED',
        reason: 'email_confirmation',
      });
    }
  });

  it('falls back to a generic publisher restriction for unknown platforms', () => {
    const decision = decideProvisioning(
      input({ platform: 'mailchimp', signupUrl: 'https://x.com/subscribe' }),
    );
    expect(decision).toMatchObject({
      state: 'VERIFICATION_REQUIRED',
      reason: 'publisher_restriction',
    });
  });

  it('FAILS with no_public_signup when there is nowhere to send the user', () => {
    expect(decideProvisioning(input())).toMatchObject({
      state: 'FAILED',
      reason: 'no_public_signup',
    });
  });

  it('FAILS with provider_error when signup was rejected and there is no fallback', () => {
    expect(decideProvisioning(input({ providerOutcome: 'failed' }))).toMatchObject({
      state: 'FAILED',
      reason: 'provider_error',
    });
  });

  it('never returns a captcha reason on its own — CAPTCHAs are reported, never solved', () => {
    const reasons = new Set<string>();
    for (const providerOutcome of [
      'subscribed',
      'signup_pending',
      'no_handler',
      'attempt_failed',
      'failed',
      'unavailable',
    ] as const) {
      for (const signupUrl of [null, 'https://x.com/subscribe']) {
        for (const platform of [null, 'substack', 'mailchimp']) {
          for (const deliverableIssues of [0, 2]) {
            const d = decideProvisioning(
              input({ providerOutcome, signupUrl, platform, deliverableIssues }),
            );
            if ('reason' in d) reasons.add(d.reason);
          }
        }
      }
    }
    expect(reasons.has('captcha')).toBe(false);
  });
});

describe('canTransition', () => {
  it('never demotes a working subscription except to cancelled', () => {
    expect(canTransition('ACTIVE', 'PENDING')).toBe(false);
    expect(canTransition('ACTIVE', 'FAILED')).toBe(false);
    expect(canTransition('ACTIVE', 'VERIFICATION_REQUIRED')).toBe(false);
    expect(canTransition('ACTIVE', 'CANCELLED')).toBe(true);
    expect(canTransition('ACTIVE', 'ACTIVE')).toBe(true);
  });

  it('lets setup progress forward and lets a failure be retried', () => {
    expect(canTransition('PENDING', 'VERIFICATION_REQUIRED')).toBe(true);
    expect(canTransition('VERIFICATION_REQUIRED', 'ACTIVE')).toBe(true);
    expect(canTransition('FAILED', 'PENDING')).toBe(true);
    expect(canTransition('CANCELLED', 'ACTIVE')).toBe(true);
  });

  it('does not let verification fall back to pending', () => {
    expect(canTransition('VERIFICATION_REQUIRED', 'PENDING')).toBe(false);
  });
});
