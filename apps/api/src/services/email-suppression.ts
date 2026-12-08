import type { EmailSuppressionReason, PrismaClient } from '@prisma/client';

export interface SuppressionDeps {
  prisma: PrismaClient;
}

export interface SuppressInput {
  email: string;
  reason: EmailSuppressionReason;
  /** Free-form context, e.g. a bounce description. */
  detail?: string;
}

/** Trim + lowercase so suppression matching is case-insensitive. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** True when the address must not receive mail. */
export async function isSuppressed(deps: SuppressionDeps, email: string): Promise<boolean> {
  const found = await deps.prisma.emailSuppression.findUnique({
    where: { email: normalizeEmail(email) },
    select: { id: true },
  });
  return found !== null;
}

/**
 * Add or refresh a suppression. Idempotent on the normalized address — a
 * repeat bounce just updates the reason/detail rather than erroring.
 */
export async function suppress(deps: SuppressionDeps, input: SuppressInput): Promise<void> {
  const email = normalizeEmail(input.email);
  const detail = input.detail ?? null;
  await deps.prisma.emailSuppression.upsert({
    where: { email },
    create: { email, reason: input.reason, detail },
    update: { reason: input.reason, detail },
  });
}

/** Remove a suppression (e.g. a re-subscribe). No-op if absent. */
export async function unsuppress(deps: SuppressionDeps, email: string): Promise<void> {
  await deps.prisma.emailSuppression.deleteMany({
    where: { email: normalizeEmail(email) },
  });
}
