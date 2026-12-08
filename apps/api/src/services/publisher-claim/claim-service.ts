import type { PrismaClient } from '@prisma/client';
import {
  claimExpiry,
  emailIsAtDomain,
  issueToken,
  normalizeDomain,
  verifyDnsToken,
  type TxtResolver,
} from './verify.js';

/**
 * The claim lifecycle, and the one question the rest of the app asks it:
 * **does this domain have a live verified claim right now?**
 *
 * That question is answered from the database on every call. Nothing caches a
 * claim into a session or a token, which is what makes revocation take effect
 * immediately rather than at the next login — the difference between a
 * revocation and a note saying we would like one.
 */

export interface ClaimDeps {
  prisma: PrismaClient;
  resolveTxt?: TxtResolver;
}

async function log(
  prisma: PrismaClient,
  claimId: string,
  action: string,
  actor: string,
  detail?: string,
): Promise<void> {
  // Never the token: this log is read by admins and dumped into support
  // threads, and the token is the thing that proves control.
  await prisma.publisherClaimEvent.create({
    data: { claimId, action, actor, detail: detail ?? null },
  });
}

export interface StartResult {
  /** The token to publish, returned only to the caller who started the claim. */
  token: string;
  domain: string;
  method: 'DNS_TXT' | 'EMAIL';
  expiresAt: Date;
}

/**
 * Issue a token for a domain.
 *
 * For `EMAIL`, the address must be AT the domain — that is the whole proof, so
 * it is checked before anything is written rather than at verification time.
 * Returns `null` for a domain that is not a domain, and the caller answers
 * identically either way so this cannot be used to probe what we accept.
 */
export async function startClaim(
  deps: ClaimDeps,
  input: { domain: string; email: string; method: 'DNS_TXT' | 'EMAIL' },
): Promise<StartResult | null> {
  const domain = normalizeDomain(input.domain);
  if (!domain) return null;
  if (input.method === 'EMAIL' && !emailIsAtDomain(input.email, domain)) return null;

  const token = issueToken();
  const expiresAt = claimExpiry();
  const claim = await deps.prisma.publisherDomainClaim.create({
    data: {
      domain,
      token,
      method: input.method,
      claimantEmail: input.email.trim(),
      expiresAt,
    },
  });
  await log(deps.prisma, claim.id, 'ISSUED', input.email.trim(), `method=${input.method}`);
  return { token, domain, method: input.method, expiresAt };
}

export type CheckOutcome = 'VERIFIED' | 'NOT_FOUND' | 'EXPIRED' | 'REVOKED' | 'FAILED';

/**
 * Check a pending claim's evidence and settle it.
 *
 * Keyed on the token alone. A claim id or a domain would be guessable or
 * enumerable, and either would let someone drive the verification of a claim
 * that is not theirs.
 *
 * An already-REVOKED claim can never be re-verified here; reinstating is an
 * admin action that creates a new claim, so a revocation cannot be undone by
 * whoever still holds the old token.
 */
export async function checkClaim(
  deps: ClaimDeps,
  token: string,
  now: Date = new Date(),
): Promise<CheckOutcome> {
  const claim = await deps.prisma.publisherDomainClaim.findUnique({ where: { token } });
  if (!claim) return 'NOT_FOUND';
  if (claim.status === 'REVOKED') return 'REVOKED';
  if (claim.status === 'VERIFIED') return 'VERIFIED';
  if (claim.expiresAt <= now) return 'EXPIRED';

  if (claim.method === 'EMAIL') {
    // Reaching here with the token means the address at the domain received it.
    // The address was checked to be AT the domain before the token was sent, so
    // possession of it is the proof.
    await deps.prisma.publisherDomainClaim.update({
      where: { id: claim.id },
      data: { status: 'VERIFIED', verifiedAt: now },
    });
    await log(deps.prisma, claim.id, 'VERIFIED', claim.claimantEmail, 'method=EMAIL');
    return 'VERIFIED';
  }

  const result = await verifyDnsToken(claim.domain, claim.token, deps.resolveTxt);
  if (!result.ok) {
    await log(deps.prisma, claim.id, 'VERIFICATION_FAILED', claim.claimantEmail, result.reason);
    return 'FAILED';
  }
  await deps.prisma.publisherDomainClaim.update({
    where: { id: claim.id },
    data: { status: 'VERIFIED', verifiedAt: now },
  });
  await log(deps.prisma, claim.id, 'VERIFIED', claim.claimantEmail, 'method=DNS_TXT');
  return 'VERIFIED';
}

/**
 * **The authorization question.** Asked live, every time.
 *
 * A verified claim that has been revoked, or whose row has gone, stops granting
 * access on the very next call — there is no window in which a cached answer is
 * still good.
 */
export async function domainIsClaimedBy(
  deps: ClaimDeps,
  domain: string,
  email: string,
): Promise<boolean> {
  const normalized = normalizeDomain(domain);
  if (!normalized) return false;
  const claim = await deps.prisma.publisherDomainClaim.findFirst({
    where: {
      domain: normalized,
      status: 'VERIFIED',
      claimantEmail: email.trim(),
    },
  });
  return claim !== null;
}

/** Revoke every live claim on a domain. Immediate, by construction. */
export async function revokeClaimsForDomain(
  deps: ClaimDeps,
  domain: string,
  actor: string,
  reason: string,
): Promise<number> {
  const normalized = normalizeDomain(domain);
  if (!normalized) return 0;
  const claims = await deps.prisma.publisherDomainClaim.findMany({
    where: { domain: normalized, status: { in: ['PENDING', 'VERIFIED'] } },
  });
  for (const claim of claims) {
    await deps.prisma.publisherDomainClaim.update({
      where: { id: claim.id },
      data: { status: 'REVOKED', revokedAt: new Date() },
    });
    await log(deps.prisma, claim.id, 'REVOKED', actor, reason);
  }
  return claims.length;
}
