import {
  productFeedbackEmailSubject,
  renderProductFeedbackEmail,
  renderProductFeedbackEmailText,
  type ProductFeedbackEmailProps,
} from '@nevarro/email';
import type { EmailTransport } from './email-transport.js';

export interface SendFeedbackEmailDeps {
  transport: EmailTransport;
  /** From address for the message (config.EMAIL_FROM_ADDRESS). */
  fromAddress: string;
  /** Private inbox the submission is forwarded to (config.FEEDBACK_INBOX_ADDRESS). */
  inboxAddress: string;
}

export interface SendFeedbackEmailInput {
  category: string;
  message: string;
  submitterEmail: string;
  submitterId: string;
  createdAt: string;
}

/**
 * Forwards one product-feedback submission to the private feedback inbox.
 *
 * Pure send: the caller decides whether to fire it best-effort. It always is
 * today — the DB row is the source of truth and a submission must never fail
 * because mail is down or unconfigured.
 *
 * `replyTo` is the submitter, so answering the notification reaches the user
 * without anyone having to copy an address out of the admin page.
 */
export async function sendFeedbackEmail(
  deps: SendFeedbackEmailDeps,
  input: SendFeedbackEmailInput,
): Promise<{ to: string; subject: string }> {
  const props: ProductFeedbackEmailProps = {
    category: input.category,
    message: input.message,
    submitterEmail: input.submitterEmail,
    submitterId: input.submitterId,
    createdAt: input.createdAt,
  };
  const subject = productFeedbackEmailSubject(props);

  await deps.transport.send({
    to: deps.inboxAddress,
    from: deps.fromAddress,
    subject,
    html: renderProductFeedbackEmail(props),
    text: renderProductFeedbackEmailText(props),
    replyTo: input.submitterEmail,
  });

  return { to: deps.inboxAddress, subject };
}
