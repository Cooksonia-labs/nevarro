import { randomBytes } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { UserIssueEventType } from '@prisma/client';
import type { SignedUrlSigner } from './r2.js';

export const SHARE_TOKEN_BYTES = 18;
export const DEFAULT_SHARE_EXPIRY_DAYS = 30;
export const MAX_SHARES_PER_USER_PER_DAY = 20;
export const MIN_EXPIRY_DAYS = 1;
export const MAX_EXPIRY_DAYS = 365;

export class IssueNotFoundForShareError extends Error {
  constructor() {
    super('Issue not found');
    this.name = 'IssueNotFoundForShareError';
  }
}

export class ShareRateLimitError extends Error {
  constructor(public readonly limit: number) {
    super('Share rate limit exceeded');
    this.name = 'ShareRateLimitError';
  }
}

export class ShareNotFoundError extends Error {
  constructor() {
    super('Share not found');
    this.name = 'ShareNotFoundError';
  }
}

export class ShareExpiredError extends Error {
  constructor() {
    super('Share expired');
    this.name = 'ShareExpiredError';
  }
}

/**
 * The sharer pulled the link back. Distinct from `ShareExpiredError` so logs
 * and the reader can tell "the clock ran out" from "the owner revoked this" —
 * they are different events and only one of them is a decision someone made.
 * Both surface as 410 Gone; there is nothing to reveal by separating them at
 * the wire level, and a 404 would wrongly imply the link never existed.
 */
export class ShareRevokedError extends Error {
  constructor() {
    super('Share revoked');
    this.name = 'ShareRevokedError';
  }
}

export function generateShareToken(bytes = SHARE_TOKEN_BYTES): string {
  return randomBytes(bytes).toString('base64url');
}

export function computeExpiry(now: Date, days: number): Date {
  return new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
}

export interface ShareDeps {
  prisma: PrismaClient;
}

export interface CreateShareInput {
  issueId: string;
  expiryDays?: number;
  now?: Date;
}

export interface CreatedShare {
  id: string;
  token: string;
  expiresAt: string;
  viewCount: number;
}

export async function createShare(
  deps: ShareDeps,
  userId: string,
  input: CreateShareInput,
): Promise<CreatedShare> {
  const { prisma } = deps;
  const now = input.now ?? new Date();
  const days = clampExpiryDays(input.expiryDays ?? DEFAULT_SHARE_EXPIRY_DAYS);

  const issue = await prisma.newsletterIssue.findUnique({
    where: { id: input.issueId },
    select: { id: true, senderId: true, deliveredToUserId: true },
  });
  if (!issue) throw new IssueNotFoundForShareError();

  // A personalized copy is not the sharer's to publish. `createShare` mints a
  // token that renders the full body to anyone unauthenticated, so sharing one
  // would turn a per-reader edition — carrying its recipient's name, referral
  // code and unique manage-preferences link — into a public URL. F-1.
  if (issue.deliveredToUserId && issue.deliveredToUserId !== userId) {
    throw new IssueNotFoundForShareError();
  }

  const subscription = await prisma.subscription.findUnique({
    where: { userId_senderId: { userId, senderId: issue.senderId } },
    select: { id: true },
  });
  if (!subscription) throw new IssueNotFoundForShareError();

  const startOfDay = new Date(now);
  startOfDay.setUTCHours(0, 0, 0, 0);
  const sharesToday = await prisma.share.count({
    where: { createdById: userId, createdAt: { gte: startOfDay } },
  });
  if (sharesToday >= MAX_SHARES_PER_USER_PER_DAY) {
    throw new ShareRateLimitError(MAX_SHARES_PER_USER_PER_DAY);
  }

  const share = await prisma.share.create({
    data: {
      issueId: input.issueId,
      createdById: userId,
      token: generateShareToken(),
      expiresAt: computeExpiry(now, days),
    },
    select: { id: true, token: true, expiresAt: true, viewCount: true },
  });

  await prisma.userIssueEvent.create({
    data: {
      userId,
      issueId: input.issueId,
      eventType: UserIssueEventType.SHARED,
      occurredAt: now,
    },
  });

  return {
    id: share.id,
    token: share.token,
    expiresAt: share.expiresAt.toISOString(),
    viewCount: share.viewCount,
  };
}

export interface PublicShareView {
  subject: string;
  receivedAt: string;
  sender: {
    fromName: string;
    fromEmail: string;
    domain: string;
  };
  htmlStorageKey: string;
  viewCount: number;
}

export interface FetchPublicShareDeps extends ShareDeps {
  signer: SignedUrlSigner;
}

export async function fetchPublicShare(
  deps: ShareDeps,
  token: string,
  now: Date = new Date(),
): Promise<PublicShareView> {
  const { prisma } = deps;

  const share = await prisma.share.findUnique({
    where: { token },
    select: {
      id: true,
      expiresAt: true,
      revokedAt: true,
      issue: {
        select: {
          subject: true,
          receivedAt: true,
          htmlStorageKey: true,
          sender: {
            select: { fromName: true, fromEmail: true, domain: true },
          },
        },
      },
    },
  });
  if (!share) throw new ShareNotFoundError();
  // Revocation is checked before expiry: a revoked link is revoked whether or
  // not the clock also ran out, and the owner should see the state they caused.
  if (share.revokedAt) throw new ShareRevokedError();
  if (share.expiresAt.getTime() <= now.getTime()) throw new ShareExpiredError();

  const updated = await prisma.share.update({
    where: { id: share.id },
    data: { viewCount: { increment: 1 } },
    select: { viewCount: true },
  });

  return {
    subject: share.issue.subject,
    receivedAt: share.issue.receivedAt.toISOString(),
    sender: share.issue.sender,
    htmlStorageKey: share.issue.htmlStorageKey,
    viewCount: updated.viewCount,
  };
}

export interface ShareMetadata {
  subject: string;
  senderName: string;
  senderDomain: string;
  receivedAt: string;
}

/**
 * Read-only metadata fetch for the public share token. Used by the
 * OG image + HTML preview endpoints — does **not** increment the
 * view count (bot scrapes shouldn't inflate the user-facing number).
 */
export async function fetchShareMetadata(
  deps: ShareDeps,
  token: string,
  now: Date = new Date(),
): Promise<ShareMetadata> {
  const { prisma } = deps;
  const share = await prisma.share.findUnique({
    where: { token },
    select: {
      expiresAt: true,
      revokedAt: true,
      issue: {
        select: {
          subject: true,
          receivedAt: true,
          sender: { select: { fromName: true, domain: true } },
        },
      },
    },
  });
  if (!share) throw new ShareNotFoundError();
  // The OG/preview surfaces leak subject + sender to anyone with the token, so
  // they must honour revocation exactly as the reader does. Missing this here
  // would leave a revoked link's metadata publicly readable forever.
  if (share.revokedAt) throw new ShareRevokedError();
  if (share.expiresAt.getTime() <= now.getTime()) throw new ShareExpiredError();
  return {
    subject: share.issue.subject,
    senderName: share.issue.sender.fromName,
    senderDomain: share.issue.sender.domain,
    receivedAt: share.issue.receivedAt.toISOString(),
  };
}

export async function findShareForToken(
  deps: ShareDeps,
  token: string,
  now: Date = new Date(),
): Promise<{ htmlStorageKey: string }> {
  const { prisma } = deps;
  const share = await prisma.share.findUnique({
    where: { token },
    select: { expiresAt: true, revokedAt: true, issue: { select: { htmlStorageKey: true } } },
  });
  if (!share) throw new ShareNotFoundError();
  // This backs the share reader's image proxy. Without the revocation check a
  // killed link would still serve the edition's images — the body would 410
  // while its pictures stayed fetchable, which is not what "revoked" means.
  if (share.revokedAt) throw new ShareRevokedError();
  if (share.expiresAt.getTime() <= now.getTime()) throw new ShareExpiredError();
  return { htmlStorageKey: share.issue.htmlStorageKey };
}

export interface IssueShareSummary {
  token: string;
  url: string;
  viewCount: number;
  expiresAt: string;
}

export async function latestShareForIssue(
  deps: ShareDeps,
  userId: string,
  issueId: string,
  publicBaseUrl: string,
): Promise<IssueShareSummary | null> {
  const { prisma } = deps;
  const share = await prisma.share.findFirst({
    where: { createdById: userId, issueId },
    orderBy: { createdAt: 'desc' },
    select: { token: true, viewCount: true, expiresAt: true },
  });
  if (!share) return null;
  return {
    token: share.token,
    url: buildShareUrl(publicBaseUrl, share.token),
    viewCount: share.viewCount,
    expiresAt: share.expiresAt.toISOString(),
  };
}

export function buildShareUrl(baseUrl: string, token: string): string {
  const trimmed = baseUrl.replace(/\/$/, '');
  return `${trimmed}/s/${encodeURIComponent(token)}`;
}

export function clampExpiryDays(days: number): number {
  if (!Number.isFinite(days)) return DEFAULT_SHARE_EXPIRY_DAYS;
  return Math.max(MIN_EXPIRY_DAYS, Math.min(MAX_EXPIRY_DAYS, Math.floor(days)));
}

export type ShareStatus = 'active' | 'expired' | 'revoked';

export interface OwnedShare {
  id: string;
  token: string;
  url: string;
  issueId: string;
  subject: string;
  senderName: string;
  status: ShareStatus;
  viewCount: number;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
}

function shareStatus(share: { expiresAt: Date; revokedAt: Date | null }, now: Date): ShareStatus {
  if (share.revokedAt) return 'revoked';
  return share.expiresAt.getTime() <= now.getTime() ? 'expired' : 'active';
}

/**
 * Every share the user has created, newest first — including expired and
 * revoked ones.
 *
 * Dead links are listed on purpose. "What have I shared, and is it still live"
 * cannot be answered by a list that hides everything already dead: the reader
 * would have no way to tell a link they revoked from one that never existed,
 * and no record that they shared a given edition at all.
 *
 * The token is returned because it is the user's own capability and they need
 * it to recognise, re-copy, or revoke the right link.
 */
export async function listSharesForUser(
  deps: ShareDeps,
  userId: string,
  publicBaseUrl: string,
  now: Date = new Date(),
): Promise<OwnedShare[]> {
  const shares = await deps.prisma.share.findMany({
    where: { createdById: userId },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      token: true,
      issueId: true,
      viewCount: true,
      createdAt: true,
      expiresAt: true,
      revokedAt: true,
      issue: { select: { subject: true, sender: { select: { fromName: true } } } },
    },
  });

  return shares.map((share) => ({
    id: share.id,
    token: share.token,
    url: buildShareUrl(publicBaseUrl, share.token),
    issueId: share.issueId,
    subject: share.issue.subject,
    senderName: share.issue.sender.fromName,
    status: shareStatus(share, now),
    viewCount: share.viewCount,
    createdAt: share.createdAt.toISOString(),
    expiresAt: share.expiresAt.toISOString(),
    revokedAt: share.revokedAt?.toISOString() ?? null,
  }));
}

/**
 * Kill a share link. Scoped by `createdById`, so one user can never revoke
 * another's share — the same rule the rest of the share surface uses, and the
 * reason this takes a userId rather than trusting the token alone.
 *
 * Idempotent: revoking an already-revoked share keeps the original timestamp
 * rather than moving it. "When did I pull this back" must not drift because
 * someone clicked twice.
 *
 * A token that does not exist, or belongs to someone else, raises
 * `ShareNotFoundError` — identical responses for both, so this cannot be used
 * to test whether a token exists.
 */
export async function revokeShare(
  deps: ShareDeps,
  userId: string,
  token: string,
  now: Date = new Date(),
): Promise<{ revokedAt: string; retractedCopies: number }> {
  const share = await deps.prisma.share.findUnique({
    where: { token },
    select: { id: true, createdById: true, revokedAt: true },
  });
  if (!share || share.createdById !== userId) throw new ShareNotFoundError();

  // Mark first, then retract. `sendShareToFriend` re-checks `revokedAt` after
  // it writes a copy, so a send racing this revoke either lands before the
  // sweep (and is swept) or sees the mark (and removes its own copy). Either
  // order ends with no copy. F-7.
  const revokedAt =
    share.revokedAt ??
    (
      await deps.prisma.share.update({
        where: { id: share.id },
        data: { revokedAt: now },
        select: { revokedAt: true },
      })
    ).revokedAt!;

  // The link is only half of what a share hands out. A send to another Nevarro
  // reader writes a copy straight into their inbox, and pulling the link back
  // while leaving that copy is not pulling it back. Swept on a repeat revoke
  // too, so a second click also cleans up anything a race left behind.
  const { count } = await deps.prisma.newsletterIssue.deleteMany({
    where: { viaShareId: share.id, kind: 'SHARED' },
  });

  return { revokedAt: revokedAt.toISOString(), retractedCopies: count };
}
