import { describe, expect, it } from 'vitest';
import { renderWelcomeEmail, welcomeEmailSubject } from '@nevarro/email';
import { sendWelcomeEmail } from '../src/services/welcome-email.js';
import type { EmailMessage, EmailTransport } from '../src/services/email-transport.js';

function fakeTransport() {
  const sent: EmailMessage[] = [];
  const transport: EmailTransport = {
    async send(message) {
      sent.push(message);
    },
    delivers: true,
  };
  return { transport, sent };
}

describe('welcome email', () => {
  it('renders the three product pillars, the in-app getting-started, and a CTA', () => {
    const html = renderWelcomeEmail({ appUrl: 'https://nevarroapp.com' });
    expect(html).toContain('Welcome to Nevarro');
    expect(html).toContain('https://nevarroapp.com');
    const lower = html.toLowerCase();
    expect(lower).toContain('focused inbox');
    expect(lower).toContain('cost intelligence');
    expect(lower).toContain('reading habits');
    expect(lower).toContain('add new'); // in-app discovery, the way you subscribe now
    expect(lower).toContain('open your inbox'); // CTA
  });

  it('does not promote email forwarding — discovery is in-app now', () => {
    const html = renderWelcomeEmail({ appUrl: 'https://nevarroapp.com' }).toLowerCase();
    expect(html).not.toContain('forwarding address');
    expect(html).not.toContain('in.nevarroapp.com');
  });

  it('sends via the transport to the new user with the welcome subject', async () => {
    const { transport, sent } = fakeTransport();
    const result = await sendWelcomeEmail(
      {
        transport,
        fromAddress: 'Nevarro <hello@nevarroapp.com>',
        appUrl: 'https://nevarroapp.com',
      },
      { email: 'new@user.com' },
    );

    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe('new@user.com');
    expect(sent[0]!.from).toBe('Nevarro <hello@nevarroapp.com>');
    expect(sent[0]!.subject).toBe(welcomeEmailSubject());
    expect(sent[0]!.html).toContain('Add new');
    expect(result.to).toBe('new@user.com');
  });
});
