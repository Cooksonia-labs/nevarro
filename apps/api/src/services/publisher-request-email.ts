import type { EmailTransport } from './email-transport.js';

export interface SendPublisherRequestEmailDeps {
  transport: EmailTransport;
  /** From address for the message (config.EMAIL_FROM_ADDRESS). */
  fromAddress: string;
  /** Private inbox the request is forwarded to (config.FEEDBACK_INBOX_ADDRESS). */
  inboxAddress: string;
}

export interface SendPublisherRequestEmailInput {
  publication: string;
  kind: string;
  message: string;
  publisherEmail: string;
  createdAt: Date;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Forwards one publisher correction/removal request to the private inbox.
 *
 * Written inline rather than as a `@nevarro/email` React template, unlike the
 * product-feedback notification. That is a deliberate exception: this is a
 * five-field internal notice nobody outside the team reads, and a React Email
 * template would add a package export, a snapshot and a render path for markup
 * whose only requirement is to be legible in a mail client.
 *
 * Every value here is attacker-supplied — the endpoint is unauthenticated — so
 * the HTML body escapes all of it. The subject carries the publication slug,
 * which the schema has already constrained to a slug shape.
 *
 * `replyTo` is the publisher, so answering the notification reaches them
 * directly. For a removal that reply IS the process: we confirm, then make the
 * change.
 */
export async function sendPublisherRequestEmail(
  deps: SendPublisherRequestEmailDeps,
  input: SendPublisherRequestEmailInput,
): Promise<{ to: string; subject: string }> {
  const verb = input.kind === 'REMOVAL' ? 'Removal' : 'Correction';
  const subject = `[Publisher] ${verb} requested — ${input.publication}`;

  const text = [
    `${verb} requested for: ${input.publication}`,
    `From: ${input.publisherEmail}`,
    `Received: ${input.createdAt.toISOString()}`,
    '',
    input.message,
    '',
    '---',
    'Directory page: https://nevarroapp.com/newsletter/' + input.publication,
    'How to action this: docs/PUBLISHER-REQUESTS.md',
  ].join('\n');

  const html = [
    `<p><strong>${escapeHtml(verb)} requested for:</strong> ${escapeHtml(input.publication)}</p>`,
    `<p><strong>From:</strong> ${escapeHtml(input.publisherEmail)}<br />`,
    `<strong>Received:</strong> ${escapeHtml(input.createdAt.toISOString())}</p>`,
    `<blockquote>${escapeHtml(input.message).replace(/\n/g, '<br />')}</blockquote>`,
    `<hr />`,
    `<p><a href="https://nevarroapp.com/newsletter/${encodeURIComponent(input.publication)}">Directory page</a>`,
    ` &middot; How to action this: <code>docs/PUBLISHER-REQUESTS.md</code></p>`,
  ].join('');

  await deps.transport.send({
    to: deps.inboxAddress,
    from: deps.fromAddress,
    subject,
    html,
    text,
    replyTo: input.publisherEmail,
  });

  return { to: deps.inboxAddress, subject };
}
