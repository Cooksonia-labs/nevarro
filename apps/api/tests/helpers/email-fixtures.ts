import type { storeEmailIssue } from '../../src/services/email/storage-service.js';

/**
 * Complete, typed inputs for `storeEmailIssue`.
 *
 * The suites that call it used to pass partial objects past a
 * `@ts-expect-error` on the import, so a field the service started reading
 * arrived as `undefined` and nobody was told. Typed builders make every
 * required field explicit and keep the defaults in one place.
 */
type StoreInput = Parameters<typeof storeEmailIssue>[1];
export type ParsedEmailFixture = StoreInput['parsed'];
export type SanitizedFixture = StoreInput['sanitized'];

export function parsedEmailFixture(over: Partial<ParsedEmailFixture> = {}): ParsedEmailFixture {
  const subject = over.subject ?? 'An edition';
  return {
    subject,
    htmlBody: `<p>${subject}</p>`,
    textBody: subject,
    headers: new Map<string, string>(),
    listUnsubscribeHttp: null,
    listUnsubscribeMailto: null,
    listUnsubscribePost: false,
    fromEmail: 'news@example.com',
    fromName: 'News',
    replyTo: null,
    toAddresses: [],
    envelopeRecipient: null,
    date: new Date('2026-09-04T11:00:00Z'),
    attachments: [],
    messageId: `<${subject.replace(/\W+/g, '-')}@example.com>`,
    contentHash: `hash-${subject}`,
    ...over,
  };
}

export function sanitizedFixture(over: Partial<SanitizedFixture> = {}): SanitizedFixture {
  return {
    sanitizedHtml: '<p>body</p>',
    wordCount: 1,
    estimatedReadMinutes: 1,
    readTimeSeconds: 30,
    ...over,
  };
}
