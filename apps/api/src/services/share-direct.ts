import { type PrismaClient, NewsletterIssueKind } from '@prisma/client';
import { ShareExpiredError, ShareRevokedError, ShareNotFoundError } from './share-service.js';
import { deriveSenderName, sendShareEmail, type EmailTransport } from './share-email.js';

/**
 * Direct "send this edition to a friend" delivery.
 *
 * If the recipient email belongs to a Nevarro account, the edition is
 * materialized straight into their inbox as a `kind=SHARED` issue (same
 * pattern as web clips: one synthetic per-user sender + an upserted
 * subscription), pointing at the sharer's existing HTML object in storage.
 * Otherwise it falls back to the regular share email with the public link.
 *
 * Callers must not disclose which path ran — the response is the same
 * either way so the endpoint can't be used to probe for accounts.
 */

const SHARED_EDITIONS_DOMAIN = 'shared.flimsi.local';

function sharedEditionsFromEmail(userId: string): string {
  return `shared+${userId}@${SHARED_EDITIONS_DOMAIN}`;
}

async function ensureSharedEditionsSender(prisma: PrismaClient, userId: string): Promise<string> {
  const fromEmail = sharedEditionsFromEmail(userId);
  const existing = await prisma.newsletterSender.findUnique({
    where: { fromEmail },
    select: { id: true },
  });
  if (existing) {
    await prisma.subscription.upsert({
      where: { userId_senderId: { userId, senderId: existing.id } },
      create: { userId, senderId: existing.id, status: 'ACTIVE' },
      update: {},
    });
    return existing.id;
  }

  const sender = await prisma.newsletterSender.create({
    data: {
      fromEmail,
      fromName: 'Shared with you',
      domain: SHARED_EDITIONS_DOMAIN,
      category: 'shared',
    },
    select: { id: true },
  });
  await prisma.subscription.create({
    data: { userId, senderId: sender.id, status: 'ACTIVE' },
  });
  return sender.id;
}

export interface SendShareToFriendDeps {
  prisma: PrismaClient;
  transport: EmailTransport;
  webOrigin: string;
  fromAddress: string;
  /** Best-effort new-edition push hook; failures never fail the send. */
  onIssueCreated?: (userId: string, issueId: string) => void | Promise<void>;
}

export interface SendShareToFriendInput {
  token: string;
  senderUserId: string;
  recipientEmail: string;
  personalNote?: string;
}

export type ShareDelivery = 'inbox' | 'email';

export async function sendShareToFriend(
  deps: SendShareToFriendDeps,
  input: SendShareToFriendInput,
): Promise<ShareDelivery> {
  const { prisma } = deps;

  const share = await prisma.share.findUnique({
    where: { token: input.token },
    select: {
      id: true,
      createdById: true,
      expiresAt: true,
      revokedAt: true,
      issue: {
        select: {
          subject: true,
          snippet: true,
          htmlStorageKey: true,
          readTimeSeconds: true,
        },
      },
      createdBy: { select: { id: true, email: true, username: true } },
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

  // Email is Citext, so lookup is case-insensitive.
  const recipient = await prisma.user.findUnique({
    where: { email: input.recipientEmail },
    select: { id: true },
  });

  if (!recipient) {
    await sendShareEmail(
      {
        prisma,
        transport: deps.transport,
        webOrigin: deps.webOrigin,
        fromAddress: deps.fromAddress,
      },
      {
        token: input.token,
        senderUserId: input.senderUserId,
        recipientEmail: input.recipientEmail,
        ...(input.personalNote ? { personalNote: input.personalNote } : {}),
      },
    );
    return 'email';
  }

  const senderId = await ensureSharedEditionsSender(prisma, recipient.id);

  // Re-sending the same edition to the same person is a no-op (double
  // clicks, impatience) — they already have their copy.
  const already = await prisma.newsletterIssue.findFirst({
    where: {
      senderId,
      kind: NewsletterIssueKind.SHARED,
      sharedByUserId: share.createdBy.id,
      htmlStorageKey: share.issue.htmlStorageKey,
    },
    select: { id: true },
  });
  if (already) return 'inbox';

  const sharerName = share.createdBy.username ?? deriveSenderName(share.createdBy.email);
  const issue = await prisma.newsletterIssue.create({
    data: {
      senderId,
      kind: NewsletterIssueKind.SHARED,
      subject: share.issue.subject,
      snippet: share.issue.snippet,
      // Same storage object as the original — shared editions never copy
      // the HTML, they only add an inbox row pointing at it.
      htmlStorageKey: share.issue.htmlStorageKey,
      author: sharerName,
      readTimeSeconds: share.issue.readTimeSeconds,
      receivedAt: new Date(),
      sharedByUserId: share.createdBy.id,
      sharedNote: input.personalNote ?? null,
      // This row belongs to exactly one reader, so say so. Left NULL it means
      // "carried for everyone" to `readableEditionWhere`, and the only thing
      // keeping it private was that nobody else held a subscription to the
      // per-recipient synthetic sender — a guarantee `POST /subscriptions/subscribe`
      // hands out to anyone who knows the sender id. See F-24.
      deliveredToUserId: recipient.id,
      // Ties the copy to this link so revoking the link retracts it (F-7).
      viaShareId: share.id,
    },
    select: { id: true },
  });

  // Revoked while we were writing? `revokeShare` marks before it sweeps, so if
  // the mark is visible now our copy may have missed the sweep; remove it
  // ourselves rather than leave a copy of a link the sharer pulled back.
  const stillLive = await prisma.share.findUnique({
    where: { id: share.id },
    select: { revokedAt: true },
  });
  if (!stillLive || stillLive.revokedAt) {
    await prisma.newsletterIssue.deleteMany({ where: { id: issue.id } });
    throw new ShareRevokedError();
  }

  if (deps.onIssueCreated) {
    try {
      await deps.onIssueCreated(recipient.id, issue.id);
    } catch {
      // best-effort notification; never fail the send
    }
  }

  return 'inbox';
}
