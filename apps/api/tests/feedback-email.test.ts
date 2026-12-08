import { describe, expect, it } from 'vitest';
import {
  productFeedbackEmailSubject,
  renderProductFeedbackEmail,
  renderProductFeedbackEmailText,
} from '@nevarro/email';
import { sendFeedbackEmail } from '../src/services/feedback-email.js';
import type { EmailMessage, EmailTransport } from '../src/services/email-transport.js';

function fakeTransport() {
  const sent: EmailMessage[] = [];
  const transport: EmailTransport = {
    delivers: true,
    async send(message) {
      sent.push(message);
    },
  };
  return { transport, sent };
}

const PROPS = {
  category: 'BUG',
  message: 'Archive is finicky',
  submitterEmail: 'user@example.com',
  submitterId: 'user-123',
  createdAt: '2026-08-05T10:30:00.000Z',
};

describe('product feedback email', () => {
  it('renders the message, the submitter, and the account id', () => {
    const html = renderProductFeedbackEmail(PROPS);
    expect(html).toContain('Archive is finicky');
    expect(html).toContain('user@example.com');
    expect(html).toContain('user-123');
    expect(html).toContain('Bug');
  });

  it('escapes a hostile message rather than emitting live markup', () => {
    const html = renderProductFeedbackEmail({
      ...PROPS,
      message: '<script>alert("xss")</script> & <img src=x onerror=1>',
    });
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('&amp;');
  });

  it('titles the subject with the category and the submitter', () => {
    expect(productFeedbackEmailSubject(PROPS)).toBe('[Feedback] Bug from user@example.com');
  });

  it('offers a plain-text alternative carrying the same message', () => {
    const text = renderProductFeedbackEmailText(PROPS);
    expect(text).toContain('Archive is finicky');
    expect(text).toContain('user@example.com');
    expect(text).not.toContain('<');
  });

  it('sends to the private inbox with the submitter as Reply-To', async () => {
    const { transport, sent } = fakeTransport();
    const result = await sendFeedbackEmail(
      {
        transport,
        fromAddress: 'Nevarro <hello@nevarroapp.com>',
        inboxAddress: 'feedback@nevarroapp.test',
      },
      PROPS,
    );

    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe('feedback@nevarroapp.test');
    expect(sent[0]!.from).toBe('Nevarro <hello@nevarroapp.com>');
    // Reply-To is the point: answering the notification reaches the user
    // without anyone copying an address out of the admin page.
    expect(sent[0]!.replyTo).toBe('user@example.com');
    expect(sent[0]!.text).toBeTruthy();
    expect(result.to).toBe('feedback@nevarroapp.test');
  });
});
