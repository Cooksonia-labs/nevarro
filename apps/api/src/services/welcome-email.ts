import {
  renderWelcomeEmail,
  renderWelcomeEmailText,
  welcomeEmailSubject,
  type WelcomeEmailProps,
} from '@nevarro/email';
import type { EmailTransport } from './email-transport.js';

export interface SendWelcomeEmailDeps {
  transport: EmailTransport;
  /** From address for the message (config.EMAIL_FROM_ADDRESS). */
  fromAddress: string;
  /** Base app URL used for the CTA + footer link (the web origin). */
  appUrl: string;
}

export interface SendWelcomeEmailInput {
  email: string;
}

/**
 * Sends the one-time welcome email a new account receives — a short tour of the
 * product (focused inbox, cost intelligence, reading habits) and how to get
 * started by discovering newsletters in-app. Pure send: the caller decides
 * whether to fire it best-effort (signup must never fail because mail is down).
 */
export async function sendWelcomeEmail(
  deps: SendWelcomeEmailDeps,
  input: SendWelcomeEmailInput,
): Promise<{ to: string; subject: string }> {
  const props: WelcomeEmailProps = { appUrl: deps.appUrl };
  const subject = welcomeEmailSubject();
  const html = renderWelcomeEmail(props);
  const text = renderWelcomeEmailText(props);

  await deps.transport.send({
    to: input.email,
    from: deps.fromAddress,
    subject,
    html,
    // HTML-only transactional mail scores worse with spam filters, and this is
    // the message that teaches a filter what mail from Nevarro looks like.
    text,
  });

  return { to: input.email, subject };
}
