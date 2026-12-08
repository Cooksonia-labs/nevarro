import {
  renderShareIssueEmail,
  renderShareIssueEmailText,
  shareIssueEmailSubject,
  type ShareIssueEmailProps,
} from '@nevarro/email';
import type { PrismaClient } from '@prisma/client';
import {
  ShareExpiredError,
  ShareRevokedError,
  ShareNotFoundError,
  buildShareUrl,
} from './share-service.js';
import {
  createLoggingEmailTransport,
  type EmailMessage,
  type EmailTransport,
} from './email-transport.js';

// The transport abstraction moved to ./email-transport.ts (alongside the real
// Postmark transport). Re-exported here so existing import sites keep working.
export { createLoggingEmailTransport };
export type { EmailMessage, EmailTransport };

export interface SendShareEmailDeps {
  prisma: PrismaClient;
  transport: EmailTransport;
  webOrigin: string;
  fromAddress: string;
}

export interface SendShareEmailInput {
  token: string;
  senderUserId: string;
  recipientEmail: string;
  personalNote?: string;
}

export async function sendShareEmail(
  deps: SendShareEmailDeps,
  input: SendShareEmailInput,
): Promise<{ to: string; subject: string }> {
  const { prisma, transport, webOrigin, fromAddress } = deps;

  const share = await prisma.share.findUnique({
    where: { token: input.token },
    select: {
      createdById: true,
      expiresAt: true,
      revokedAt: true,
      issue: {
        select: {
          subject: true,
          sender: { select: { fromName: true } },
        },
      },
      createdBy: { select: { email: true } },
    },
  });
  if (!share || share.createdById !== input.senderUserId) {
    throw new ShareNotFoundError();
  }
  // A revoked link must not be re-sendable: emailing or forwarding one
  // would hand out a capability the owner has already pulled back.
  if (share.revokedAt) {
    throw new ShareRevokedError();
  }
  if (share.expiresAt.getTime() <= Date.now()) {
    throw new ShareExpiredError();
  }

  const props: ShareIssueEmailProps = {
    senderName: deriveSenderName(share.createdBy.email),
    issueSubject: share.issue.subject,
    newsletterName: share.issue.sender.fromName,
    shareUrl: buildShareUrl(webOrigin, input.token),
    expiresAt: share.expiresAt.toISOString(),
    ...(input.personalNote ? { personalNote: input.personalNote } : {}),
  };

  const subject = shareIssueEmailSubject(props);
  const html = renderShareIssueEmail(props);
  const text = renderShareIssueEmailText(props);

  await transport.send({
    to: input.recipientEmail,
    from: fromAddress,
    subject,
    html,
    // Often the recipient's first contact with Nevarro, and the most likely of
    // our sends to be scored as bulk — it needs a real text part.
    text,
    replyTo: share.createdBy.email,
  });

  return { to: input.recipientEmail, subject };
}

export function deriveSenderName(email: string): string {
  const local = email.split('@')[0] ?? email;
  return local
    .split(/[._-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}
