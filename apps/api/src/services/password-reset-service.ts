import { createHash, randomBytes } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import {
  passwordResetEmailSubject,
  renderPasswordResetEmail,
  renderPasswordResetEmailText,
} from '@nevarro/email';
import { hashPassword } from '../utils/password.js';
import type { EmailLogger, EmailTransport } from './email-transport.js';

/** How long a reset link stays valid. Kept short — these are high-value tokens. */
export const RESET_TOKEN_TTL_MINUTES = 60;
const RESET_TOKEN_BYTES = 32;

export class PasswordResetError extends Error {
  constructor(public readonly code: 'INVALID_OR_EXPIRED') {
    super('This password reset link is invalid or has expired');
    this.name = 'PasswordResetError';
  }
}

export interface PasswordResetDeps {
  prisma: PrismaClient;
  transport: EmailTransport;
  /** Web origin the reset link points at, e.g. https://nevarroapp.com. */
  webOrigin: string;
  /** From address for the reset email. */
  fromAddress: string;
  logger: EmailLogger;
}

/** SHA-256 hex digest of a raw token. Only the digest is ever persisted. */
function hashToken(raw: string): string {
  return createHash('sha256').update(raw).digest('hex');
}

function buildResetUrl(webOrigin: string, rawToken: string): string {
  const base = webOrigin.replace(/\/$/, '');
  return `${base}/reset-password?token=${encodeURIComponent(rawToken)}`;
}

/**
 * Begin a password reset. Looks the user up by email; if found, invalidates
 * any prior tokens, issues a fresh single-use token, and emails the link.
 *
 * Returns nothing the caller should branch on — the route always responds
 * with the same 200 regardless of whether the address exists, so this
 * function never reveals account existence and swallows send failures
 * (logged, not surfaced) to keep the response uniform.
 */
export async function requestPasswordReset(deps: PasswordResetDeps, email: string): Promise<void> {
  const { prisma, transport, webOrigin, fromAddress, logger } = deps;
  const user = await prisma.user.findUnique({ where: { email: email.trim() } });
  if (!user) {
    return;
  }

  const rawToken = randomBytes(RESET_TOKEN_BYTES).toString('base64url');
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + RESET_TOKEN_TTL_MINUTES * 60 * 1000);

  // One active token per user: drop any prior ones, then issue the new token.
  await prisma.$transaction([
    prisma.passwordResetToken.deleteMany({ where: { userId: user.id } }),
    prisma.passwordResetToken.create({ data: { userId: user.id, tokenHash, expiresAt } }),
  ]);

  const resetUrl = buildResetUrl(webOrigin, rawToken);
  // Deliberately NOT awaited. The response body is already uniform, but the
  // latency was not: an unknown address returned after one indexed SELECT
  // (~1ms) while a known one waited on a live Postmark round trip
  // (100-500ms). Two orders of magnitude is a clean oracle — POST candidate
  // addresses, classify on response time, enumerate the user table. The rate
  // limiter slows that down; it does not close it.
  //
  // Send failures still never reach the caller, for the same reason they
  // didn't before: surfacing one would leak existence just as loudly.
  void transport
    .send({
      to: user.email,
      from: fromAddress,
      subject: passwordResetEmailSubject(),
      html: renderPasswordResetEmail({ resetUrl, expiresInMinutes: RESET_TOKEN_TTL_MINUTES }),
      // HTML-only transactional mail scores worse with spam filters, and this
      // is the message that must not land in spam — it is the only way back
      // into a locked-out account.
      text: renderPasswordResetEmailText({ resetUrl, expiresInMinutes: RESET_TOKEN_TTL_MINUTES }),
    })
    .catch((err: unknown) => {
      logger.error({ err, userId: user.id }, 'failed to send password reset email');
    });
}

/**
 * Redeem a reset token and set a new password. Validates the token is known,
 * unused, and unexpired, then atomically updates the password, marks the
 * token used, and clears the user's other reset tokens. Throws
 * `PasswordResetError('INVALID_OR_EXPIRED')` on any failure.
 *
 * Works for OAuth-only accounts too (no prior passwordHash), letting them add
 * password login via an email-verified flow.
 */
export async function resetPassword(
  deps: PasswordResetDeps,
  rawToken: string,
  newPassword: string,
): Promise<{ userId: string }> {
  const { prisma } = deps;
  const tokenHash = hashToken(rawToken);

  const record = await prisma.passwordResetToken.findUnique({ where: { tokenHash } });
  if (!record || record.usedAt !== null || record.expiresAt.getTime() <= Date.now()) {
    throw new PasswordResetError('INVALID_OR_EXPIRED');
  }

  const passwordHash = await hashPassword(newPassword);
  await prisma.$transaction([
    prisma.user.update({
      where: { id: record.userId },
      // Revoke every existing session. A reset is very often *because* a
      // session was stolen, and without this the thief's token survived the
      // exact action taken to stop them.
      data: { passwordHash, tokensValidAfter: new Date() },
    }),
    prisma.passwordResetToken.update({
      where: { id: record.id },
      data: { usedAt: new Date() },
    }),
    // Belt-and-suspenders: invalidate any other outstanding tokens for the user.
    prisma.passwordResetToken.deleteMany({
      where: { userId: record.userId, id: { not: record.id } },
    }),
  ]);

  return { userId: record.userId };
}
