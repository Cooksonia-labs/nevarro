import type { PrismaClient, User } from '@prisma/client';

/** One referral = one free month, applied as a 30-day credit to `paidUntil`. */
const REFERRAL_CREDIT_MS = 30 * 24 * 60 * 60 * 1000;

/** Extend a credit window by one month, stacking onto any unexpired remainder. */
function extendCredit(paidUntil: Date | null, now: number): Date {
  const base = paidUntil && paidUntil.getTime() > now ? paidUntil.getTime() : now;
  return new Date(base + REFERRAL_CREDIT_MS);
}

/**
 * Credit a new signup and their referrer for a successful referral.
 *
 * Looks up the referrer by `code`; if found (and not the new user themselves),
 * records `referredBy` on the newcomer and extends both accounts' `paidUntil`
 * by 30 days. An unknown or self-referral code is a silent no-op — a bad `?ref`
 * must never block signup.
 */
export async function applyReferral(
  prisma: PrismaClient,
  newUser: User,
  code: string,
): Promise<void> {
  const referrer = await prisma.user.findUnique({ where: { referralCode: code } });
  if (!referrer || referrer.id === newUser.id) return;

  const now = Date.now();
  await prisma.$transaction([
    prisma.user.update({
      where: { id: newUser.id },
      data: { referredBy: referrer.id, paidUntil: extendCredit(newUser.paidUntil, now) },
    }),
    prisma.user.update({
      where: { id: referrer.id },
      data: { paidUntil: extendCredit(referrer.paidUntil, now) },
    }),
  ]);
}

/** How many accounts signed up using this user's referral code. */
export function countReferrals(prisma: PrismaClient, userId: string): Promise<number> {
  return prisma.user.count({ where: { referredBy: userId } });
}
