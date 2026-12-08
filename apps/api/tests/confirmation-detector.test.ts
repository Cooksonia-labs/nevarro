import { describe, expect, it } from 'vitest';
import {
  CONFIRMATION_WINDOW_MS,
  type DetectConfirmationInput,
  detectConfirmation,
} from '../src/services/subscriptions/confirmation-detector.js';

/**
 * Every test below starts from one valid confirmation and breaks exactly one
 * thing. A detector that only ever says yes is worthless — the point of this
 * file is that each gate is shown to refuse on its own, with its own reason.
 */

const NOW = new Date('2026-08-31T12:00:00Z');

function baseInput(overrides: Partial<DetectConfirmationInput> = {}): DetectConfirmationInput {
  return {
    message: {
      subject: 'Please confirm your subscription',
      textBody: 'Click to confirm your email: https://stratechery.com/confirm?t=abc123',
      htmlBody:
        '<p>One more step.</p><a href="https://stratechery.com/confirm?t=abc123">Confirm</a>',
    },
    pending: {
      subscribeState: 'AWAITING_CONFIRMATION',
      provisionState: 'VERIFICATION_REQUIRED',
      provisionUpdatedAt: new Date(NOW.getTime() - 60 * 60 * 1000),
      expectedDomain: 'stratechery.com',
      platform: null,
    },
    suspect: false,
    now: NOW,
    ...overrides,
  };
}

describe('detectConfirmation — the happy path', () => {
  it('confirms a real double opt-in and picks the action link', () => {
    const verdict = detectConfirmation(baseInput());
    expect(verdict.confirmed).toBe(true);
    if (!verdict.confirmed) return;
    expect(verdict.url).toBe('https://stratechery.com/confirm?t=abc123');
    expect(verdict.host).toBe('stratechery.com');
    expect(verdict.matchedOn).toContain('action-hint');
  });

  it('accepts the platform confirmation host, not just the publication domain', () => {
    // A Substack confirmation for lennysnewsletter.com is signed off at
    // substack.com. Matching the publication domain alone would refuse every
    // real Substack confirmation.
    const verdict = detectConfirmation(
      baseInput({
        message: {
          subject: 'Confirm your subscription',
          textBody: 'https://substack.com/confirm/abc',
          htmlBody: '<a href="https://substack.com/confirm/abc">Confirm</a>',
        },
        pending: {
          subscribeState: 'AWAITING_CONFIRMATION',
          provisionState: 'VERIFICATION_REQUIRED',
          provisionUpdatedAt: new Date(NOW.getTime() - 1000),
          expectedDomain: 'lennysnewsletter.com',
          platform: 'substack',
        },
      }),
    );
    expect(verdict.confirmed).toBe(true);
  });
});

describe('detectConfirmation — every gate refuses on its own', () => {
  it('refuses a subscription in a terminal state', () => {
    // The safety property. Nothing is in flight, so a link arriving now is not
    // a confirmation of anything we started.
    for (const state of ['ACTIVE', 'LAPSED', 'NEEDS_HUMAN', 'CANCELLED']) {
      const verdict = detectConfirmation(
        baseInput({ pending: { ...baseInput().pending, subscribeState: state } }),
      );
      expect(verdict, `expected ${state} to be refused`).toEqual({
        confirmed: false,
        reason: 'not_pending',
      });
    }
  });

  it('refuses a row that predates the state machine', () => {
    // A null state means the subscribe path never ran for this row, so there is
    // no signup of ours in flight. Treated as terminal rather than as unknown:
    // acting on a link for a relationship we never started is the thing gate 1
    // exists to prevent.
    expect(
      detectConfirmation(baseInput({ pending: { ...baseInput().pending, subscribeState: null } })),
    ).toEqual({ confirmed: false, reason: 'not_pending' });
  });

  it('does NOT refuse on provisionState alone — the bug', () => {
    // This is the production failure, as a test. platformer.news was ACTIVE/RSS
    // because its feed parsed, and its real confirmation arrived 39 seconds
    // after the alias was minted and was refused as `not_pending`. The RSS
    // short-circuit answers "can the reader see content"; it says nothing about
    // whether a publisher signup is in flight, and gate 1 must not read it.
    const verdict = detectConfirmation(
      baseInput({
        pending: {
          ...baseInput().pending,
          provisionState: 'ACTIVE',
          subscribeState: 'AWAITING_CONFIRMATION',
        },
      }),
    );
    expect(verdict.confirmed).toBe(true);
  });

  it('accepts a confirmation that beat the submit-path transition', () => {
    // The race F0 proved is real, constructed rather than hoped for. The walk
    // RESOLVING -> SUBMITTING -> AWAITING_CONFIRMATION runs AFTER the provider
    // call returns, so a publisher confirming in under a second leaves the row
    // at REQUESTED or RESOLVING. Enumerating accepted states would refuse these
    // and the race class would stay open.
    for (const state of ['REQUESTED', 'RESOLVING', 'SUBMITTING', 'CONFIRMING', 'VERIFYING']) {
      const verdict = detectConfirmation(
        baseInput({
          pending: { ...baseInput().pending, provisionState: 'ACTIVE', subscribeState: state },
        }),
      );
      expect(verdict.confirmed, `expected ${state} to be accepted`).toBe(true);
    }
  });

  it('refuses mail that failed authentication alignment', () => {
    expect(detectConfirmation(baseInput({ suspect: true }))).toEqual({
      confirmed: false,
      reason: 'suspect_auth',
    });
  });

  it('refuses a confirmation arriving after the window', () => {
    const stale = new Date(NOW.getTime() - CONFIRMATION_WINDOW_MS - 1000);
    const verdict = detectConfirmation(
      baseInput({ pending: { ...baseInput().pending, provisionUpdatedAt: stale } }),
    );
    expect(verdict).toEqual({ confirmed: false, reason: 'stale' });
  });

  it('refuses when the signup request cannot be dated', () => {
    const verdict = detectConfirmation(
      baseInput({ pending: { ...baseInput().pending, provisionUpdatedAt: null } }),
    );
    expect(verdict).toEqual({ confirmed: false, reason: 'no_pending_timestamp' });
  });

  it('refuses when there is no publisher to compare the link against', () => {
    // With no expected domain the host gate cannot be enforced, so the only
    // safe answer is no — never an unconstrained fetch.
    const verdict = detectConfirmation(
      baseInput({
        pending: { ...baseInput().pending, expectedDomain: null, platform: null },
      }),
    );
    expect(verdict).toEqual({ confirmed: false, reason: 'unknown_publisher' });
  });

  it('refuses a message that does not read like a confirmation', () => {
    const verdict = detectConfirmation(
      baseInput({
        message: {
          subject: 'Your Tuesday briefing',
          textBody: 'Here is the news. https://stratechery.com/post/1',
          htmlBody: '<a href="https://stratechery.com/post/1">Read</a>',
        },
      }),
    );
    expect(verdict).toEqual({ confirmed: false, reason: 'no_confirmation_language' });
  });

  it('THE PHISHING GATE: refuses a link that leads somewhere else', () => {
    // Someone who learns a reader's alias can send this during the pending
    // window. Nothing else in the message distinguishes it from a real
    // confirmation — only the host does.
    const verdict = detectConfirmation(
      baseInput({
        message: {
          subject: 'Please confirm your subscription',
          textBody: 'Click to confirm your email: https://attacker.example/steal',
          htmlBody: '<a href="https://attacker.example/steal">Confirm</a>',
        },
      }),
    );
    expect(verdict).toEqual({ confirmed: false, reason: 'host_mismatch' });
  });

  it('refuses a look-alike domain that merely ends with the expected name', () => {
    const verdict = detectConfirmation(
      baseInput({
        message: {
          subject: 'Please confirm your subscription',
          textBody: 'confirm your email https://notstratechery.com/confirm',
          htmlBody: '<a href="https://notstratechery.com/confirm">Confirm</a>',
        },
      }),
    );
    expect(verdict).toEqual({ confirmed: false, reason: 'host_mismatch' });
  });

  it('refuses a link-dense message — an edition is never a confirmation', () => {
    const links = Array.from(
      { length: 7 },
      (_, i) => `<a href="https://stratechery.com/post/${i}">Story ${i}</a>`,
    ).join('');
    const verdict = detectConfirmation(
      baseInput({
        message: {
          subject: 'Please confirm your subscription',
          textBody: 'please confirm',
          htmlBody: links,
        },
      }),
    );
    expect(verdict).toEqual({ confirmed: false, reason: 'too_many_links' });
  });

  it('never treats an unsubscribe link as the confirmation link', () => {
    const verdict = detectConfirmation(
      baseInput({
        message: {
          subject: 'Please confirm your subscription',
          textBody: 'please confirm',
          htmlBody: '<a href="https://stratechery.com/unsubscribe?u=1">Unsubscribe</a>',
        },
      }),
    );
    expect(verdict).toEqual({ confirmed: false, reason: 'no_candidate_link' });
  });

  it('accepts a real confirmation that also carries an unsubscribe footer', () => {
    const verdict = detectConfirmation(
      baseInput({
        message: {
          subject: 'Please confirm your subscription',
          textBody: 'please confirm',
          htmlBody:
            '<a href="https://stratechery.com/confirm?t=1">Confirm</a>' +
            '<a href="https://stratechery.com/unsubscribe?u=1">Unsubscribe</a>',
        },
      }),
    );
    expect(verdict.confirmed).toBe(true);
    if (!verdict.confirmed) return;
    expect(verdict.url).toContain('/confirm');
  });
});

/**
 * SECURITY-REVIEW F-20. The allowlist used to fold the publication's domain to
 * its last two labels, so for a publisher on a multi-label public suffix the
 * allowed host became the suffix itself and any site under it could forge a
 * confirmation. Containment is the rule now: the link must be on the
 * publication's own domain or a subdomain of it.
 */
describe('detectConfirmation — multi-label public suffixes (F-20)', () => {
  const linkTo = (url: string) => ({
    subject: 'Please confirm your subscription',
    textBody: `Click to confirm your email: ${url}`,
    htmlBody: `<a href="${url}">Confirm</a>`,
  });
  const forPublisher = (expectedDomain: string, url: string) =>
    detectConfirmation(
      baseInput({ message: linkTo(url), pending: { ...baseInput().pending, expectedDomain } }),
    );

  it.each([
    ['thetimes.co.uk', 'https://evil.co.uk/confirm?t=1'],
    ['thedailyaus.com.au', 'https://evil.com.au/confirm?t=1'],
    ['dailymaverick.co.za', 'https://evil.co.za/confirm?t=1'],
    ['thetimes.co.uk', 'https://co.uk.evil.example/confirm?t=1'],
  ])('refuses a sibling under the suffix of %s: %s', (domain, url) => {
    expect(forPublisher(domain, url)).toEqual({ confirmed: false, reason: 'host_mismatch' });
  });

  it.each([
    ['thetimes.co.uk', 'https://thetimes.co.uk/confirm?t=1'],
    ['thetimes.co.uk', 'https://link.thetimes.co.uk/confirm?t=1'],
    ['www.thetimes.co.uk', 'https://email.thetimes.co.uk/confirm?t=1'],
    ['stratechery.com', 'https://mail.stratechery.com/confirm?t=1'],
  ])('still accepts the publication itself (%s): %s', (domain, url) => {
    expect(forPublisher(domain, url)).toMatchObject({ confirmed: true, url });
  });
});
