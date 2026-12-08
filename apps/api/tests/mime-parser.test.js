import { describe, expect, it } from 'vitest';
import {
  computeContentHash,
  normalizeAddress,
  parseListUnsubscribe,
  parsePostmarkInbound,
} from '../src/services/email/mime-parser.js';
import { fixtureToParsedEmail, fixtureToPayload } from './helpers/eml-fixtures.js';

describe('normalizeAddress', () => {
  it('strips display names and lowercases the domain', () => {
    expect(normalizeAddress('"Ben Thompson" <Letters@Stratechery.COM>')).toBe(
      'Letters@stratechery.com',
    );
    expect(normalizeAddress('plain@Example.Com')).toBe('plain@example.com');
  });

  it('handles empty input', () => {
    expect(normalizeAddress('')).toBe('');
  });
});

describe('parseListUnsubscribe', () => {
  it('splits combined mailto + http values', () => {
    const { http, mailto } = parseListUnsubscribe(
      '<mailto:unsub+a@x.com?subject=unsubscribe>, <https://x.com/unsub?t=1>',
    );
    expect(mailto).toBe('mailto:unsub+a@x.com?subject=unsubscribe');
    expect(http).toBe('https://x.com/unsub?t=1');
  });

  it('tolerates bare values without angle brackets', () => {
    const { http, mailto } = parseListUnsubscribe('https://x.com/unsub, mailto:u@x.com');
    expect(http).toBe('https://x.com/unsub');
    expect(mailto).toBe('mailto:u@x.com');
  });

  it('returns nulls for missing header', () => {
    expect(parseListUnsubscribe(undefined)).toEqual({ http: null, mailto: null });
  });
});

describe('parsePostmarkInbound (fixtures)', () => {
  it('parses the Substack fixture with one-click unsubscribe support', async () => {
    const parsed = await fixtureToParsedEmail('substack-newsletter.eml');

    expect(parsed.fromEmail).toBe('stratechery@substack.com');
    expect(parsed.fromName).toBe('Stratechery by Ben Thompson');
    expect(parsed.subject).toBe('The State of SaaS in 2026');
    // local-part case is preserved — Nevarro address ids use a mixed-case
    // alphabet and the users.flimsi_address column is case-sensitive
    expect(parsed.toAddresses).toContain('u-Ab3dEf9z@in.flimsi.app');
    expect(parsed.listUnsubscribeHttp).toBe(
      'https://stratechery.substack.com/action/disable_email?token=abc123',
    );
    expect(parsed.listUnsubscribeMailto).toBe(
      'mailto:unsubscribe+abc123@substack.com?subject=unsubscribe',
    );
    expect(parsed.listUnsubscribePost).toBe(true);
    expect(parsed.headers.get('list-id')).toContain('stratechery.substack.com');
    expect(parsed.htmlBody).toContain('The State of SaaS');
  });

  it('parses the Mailchimp fixture (http unsubscribe only, no one-click)', async () => {
    const parsed = await fixtureToParsedEmail('mailchimp-newsletter.eml');

    expect(parsed.fromEmail).toBe('crew@morningbrew.com');
    expect(parsed.listUnsubscribeHttp).toContain('list-manage.com/unsubscribe');
    expect(parsed.listUnsubscribeMailto).toBeNull();
    expect(parsed.listUnsubscribePost).toBe(false);
    expect(parsed.headers.get('precedence')).toBe('bulk');
    expect(parsed.headers.get('x-mailer')).toContain('MailChimp');
  });

  it('parses the plain reply fixture (no newsletter headers, personal reply-to)', async () => {
    const parsed = await fixtureToParsedEmail('plain-reply.eml');

    expect(parsed.fromEmail).toBe('dana.whitfield@acmecorp.com');
    expect(parsed.replyTo).toBe('dana.personal@gmail.com');
    expect(parsed.subject).toBe('Re: Q3 planning doc');
    expect(parsed.listUnsubscribeHttp).toBeNull();
    expect(parsed.listUnsubscribeMailto).toBeNull();
    expect(parsed.headers.has('list-id')).toBe(false);
  });

  it('produces a stable contentHash for the same email', async () => {
    const first = await fixtureToParsedEmail('substack-newsletter.eml');
    const second = await fixtureToParsedEmail('substack-newsletter.eml');
    expect(first.contentHash).toBe(second.contentHash);
    expect(first.contentHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('hashes different emails differently', () => {
    const date = new Date('2026-06-09T12:30:00Z');
    expect(computeContentHash('a', 'x@y.com', date)).not.toBe(
      computeContentHash('b', 'x@y.com', date),
    );
  });

  it('builds the payload with raw List-Unsubscribe header preserved', async () => {
    const payload = await fixtureToPayload('substack-newsletter.eml');
    const headers = /** @type {{ Name: string, Value: string }[]} */ (payload.Headers);
    const unsub = headers.find((h) => h.Name.toLowerCase() === 'list-unsubscribe');
    expect(unsub?.Value).toContain('mailto:unsubscribe+abc123@substack.com');
    expect(unsub?.Value).toContain('https://stratechery.substack.com');
  });

  it('falls back to a valid date when Date header is garbage', () => {
    const parsed = parsePostmarkInbound({ From: 'a@b.com', Date: 'not-a-date', Subject: 'x' });
    expect(Number.isNaN(parsed.date.getTime())).toBe(false);
  });
});
