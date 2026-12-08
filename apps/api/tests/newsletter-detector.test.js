import { describe, expect, it } from 'vitest';
import { detectNewsletter } from '../src/services/email/newsletter-detector.js';
import { fixtureToParsedEmail } from './helpers/eml-fixtures.js';

/**
 * Minimal ParsedEmail for synthetic cases.
 *
 * @param {Partial<import('../src/services/email/mime-parser.js').ParsedEmail>} overrides
 * @returns {import('../src/services/email/mime-parser.js').ParsedEmail}
 */
function makeParsed(overrides = {}) {
  return {
    htmlBody: '',
    textBody: 'hello',
    headers: new Map(),
    listUnsubscribeHttp: null,
    listUnsubscribeMailto: null,
    listUnsubscribePost: false,
    fromEmail: 'someone@example.com',
    fromName: 'Someone',
    replyTo: null,
    toAddresses: ['u-test@in.flimsi.app'],
    subject: 'Hello',
    date: new Date('2026-06-09T12:00:00Z'),
    attachments: [],
    messageId: 'mid',
    contentHash: 'hash',
    ...overrides,
  };
}

describe('detectNewsletter', () => {
  it('scores the Substack fixture as a newsletter (>= 70)', async () => {
    const result = detectNewsletter(await fixtureToParsedEmail('substack-newsletter.eml'));
    expect(result.score).toBeGreaterThanOrEqual(70);
    expect(result.classification).toBe('newsletter');
    expect(result.signals).toContain('list-unsubscribe:+40');
    expect(result.signals).toContain('list-id:+30');
    expect(result.signals).toContain('esp-domain:+25');
  });

  it('scores the Mailchimp fixture as a newsletter', async () => {
    const result = detectNewsletter(await fixtureToParsedEmail('mailchimp-newsletter.eml'));
    expect(result.score).toBeGreaterThanOrEqual(70);
    expect(result.classification).toBe('newsletter');
    expect(result.signals).toContain('precedence-bulk:+20');
  });

  it('scores a plain colleague reply below 20 and discards it', async () => {
    const result = detectNewsletter(await fixtureToParsedEmail('plain-reply.eml'));
    expect(result.score).toBeLessThan(20);
    expect(result.classification).toBe('discard');
    // Cross-domain Reply-To: a colleague's mail wants the answer somewhere
    // other than the sending organisation.
    expect(result.signals).toContain('third-party-reply-to:-20');
    expect(result.signals).toContain('reply-or-forward-subject:-30');
  });

  it('classifies mid-range scores as unclassified', () => {
    // list-id only (+30) lands exactly on the unclassified floor
    const result = detectNewsletter(
      makeParsed({ headers: new Map([['list-id', '<x.example.com>']]) }),
    );
    expect(result.score).toBe(30);
    expect(result.classification).toBe('unclassified');
  });

  it('penalizes calendar invites below zero', () => {
    const result = detectNewsletter(
      makeParsed({
        attachments: [
          { name: 'invite.ics', contentType: 'text/calendar; method=REQUEST', contentLength: 10 },
        ],
      }),
    );
    expect(result.score).toBe(-50);
    expect(result.classification).toBe('discard');
    expect(result.signals).toContain('calendar-invite:-50');
  });

  it('counts the html-ratio signal only when HTML dominates', () => {
    const htmlHeavy = detectNewsletter(
      makeParsed({ htmlBody: 'x'.repeat(700), textBody: 'y'.repeat(300) }),
    );
    expect(htmlHeavy.signals).toContain('html-ratio:+15');

    const textHeavy = detectNewsletter(
      makeParsed({ htmlBody: 'x'.repeat(300), textBody: 'y'.repeat(700) }),
    );
    expect(textHeavy.signals).not.toContain('html-ratio:+15');
  });

  it('matches ESP subdomains (mail.substack.com) but not lookalikes', () => {
    expect(detectNewsletter(makeParsed({ fromEmail: 'a@mail.substack.com' })).signals).toContain(
      'esp-domain:+25',
    );
    expect(detectNewsletter(makeParsed({ fromEmail: 'a@notsubstack.com' })).signals).not.toContain(
      'esp-domain:+25',
    );
  });

  it('does not penalize when reply-to equals from', () => {
    const result = detectNewsletter(makeParsed({ fromEmail: 'a@b.com', replyTo: 'a@b.com' }));
    expect(result.signals).not.toContain('third-party-reply-to:-20');
  });

  // `noreply@` sending and `replies@` receiving is the house style of most
  // ESPs. Penalising it cost 20 points on close to every publication we carry:
  // a real Morning Brew edition scored 55 against a threshold of 50, and its
  // welcome mail 35, discarded.
  it('does not penalize a role reply-to at the same publisher', () => {
    const result = detectNewsletter(
      makeParsed({ fromEmail: 'crew@morningbrew.com', replyTo: 'crewreplies@morningbrew.com' }),
    );
    expect(result.signals).not.toContain('third-party-reply-to:-20');
  });

  it('does not penalize a reply-to on a subdomain of the sending domain', () => {
    const result = detectNewsletter(
      makeParsed({ fromEmail: 'news@morningbrew.com', replyTo: 'r@mail.morningbrew.com' }),
    );
    expect(result.signals).not.toContain('third-party-reply-to:-20');
  });

  it('still penalizes a reply-to pointing at a different organisation', () => {
    const result = detectNewsletter(
      makeParsed({ fromEmail: 'noreply@bitsaboutmoney.com', replyTo: 'patio11@kalzumeus.com' }),
    );
    expect(result.signals).toContain('third-party-reply-to:-20');
  });

  it('is not fooled by a lookalike reply-to domain', () => {
    const result = detectNewsletter(
      makeParsed({ fromEmail: 'crew@morningbrew.com', replyTo: 'x@notmorningbrew.com' }),
    );
    expect(result.signals).toContain('third-party-reply-to:-20');
  });

  // RFC 8058. Nothing but a compliant bulk mailer offers one-click unsubscribe.
  it('scores RFC 8058 one-click unsubscribe', () => {
    const result = detectNewsletter(
      makeParsed({
        listUnsubscribeHttp: 'https://link.morningbrew.com/oc/abc',
        listUnsubscribePost: true,
      }),
    );
    expect(result.signals).toContain('list-unsubscribe-post:+10');
    // The pair alone reaches the threshold: that is the intended claim.
    expect(result.score).toBeGreaterThanOrEqual(50);
    expect(result.classification).toBe('newsletter');
  });

  it('does not score one-click unsubscribe when the header is absent', () => {
    const result = detectNewsletter(
      makeParsed({ listUnsubscribeHttp: 'https://x.example/unsub', listUnsubscribePost: false }),
    );
    expect(result.signals).not.toContain('list-unsubscribe-post:+10');
    expect(result.score).toBe(40);
  });

  it('always returns a populated signals array shapes for logging', async () => {
    const result = detectNewsletter(await fixtureToParsedEmail('substack-newsletter.eml'));
    expect(result.signals.length).toBeGreaterThan(0);
    for (const signal of result.signals) {
      expect(signal).toMatch(/^[a-z-]+:[+-]\d+$/);
    }
  });
});
