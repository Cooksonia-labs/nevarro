import type { PrismaClient } from '@prisma/client';
import { customAlphabet } from 'nanoid';

/**
 * Per-subscription ingest aliases.
 *
 * Minting the *account's* address moved to `services/accounts/` when the
 * address became a first-class entity — this file is now only the alias layer
 * built on top of one. Aliases hang off a subscription, not an account, which
 * is why they stayed behind.
 */

const MAX_ATTEMPTS = 5;

/** Local-part cap from RFC 5321 §4.5.3.1.1. We stay well inside it. */
const MAX_LOCAL_PART = 64;
const MAX_TAG_LENGTH = 24;
const generateTagSuffix = customAlphabet('abcdefghijklmnopqrstuvwxyz0123456789', 4);

/**
 * A per-source plus-addressed alias on the user's existing hidden address:
 * `u-XXXXXXXX+stratechery@in.nevarroapp.com`.
 *
 * Plus-addressing is what makes inbound mail attributable to *one subscription*
 * rather than just to a user — mail still lands in the same mailbox, but the tag
 * survives into the envelope recipient, so the ingestion worker can route on it.
 * (`normalizeAddress` in the MIME parser lowercases only the domain, so the tag
 * comes through intact.)
 *
 * Deliberately an optimisation and never a requirement: a minority of publisher
 * signup forms reject `+`, so a subscription with no alias — or mail that
 * arrives at the bare address anyway — still works via sender-based routing.
 */
export function formatIngestAlias(inboundAddress: string, tag: string): string | null {
  const at = inboundAddress.lastIndexOf('@');
  if (at <= 0) return null;
  const localPart = inboundAddress.slice(0, at);
  const domain = inboundAddress.slice(at + 1);
  // Strip any existing tag so aliasing an alias can't compound.
  const base = localPart.split('+')[0] ?? localPart;
  const safeTag = sanitizeTag(tag);
  if (!safeTag) return null;
  const candidate = `${base}+${safeTag}@${domain}`;
  return candidate.length - domain.length - 1 <= MAX_LOCAL_PART ? candidate : null;
}

/** Reduce a source domain/name to a short, address-safe tag. */
export function sanitizeTag(raw: string): string {
  return (
    raw
      .toLowerCase()
      .replace(/^www\./, '')
      // Drop the TLD so `stratechery.com` tags as `stratechery`, not `stratecherycom`.
      .replace(/\.[a-z]{2,}$/, '')
      .replace(/[^a-z0-9]+/g, '')
      .slice(0, MAX_TAG_LENGTH)
  );
}

/**
 * Allocate an alias that no other subscription holds. Collisions are only
 * possible when two users' base addresses collide (they can't — `inboundAddress`
 * is unique) or when the same user subscribes to two publications that sanitize
 * to the same tag, so a short random suffix on retry is plenty.
 *
 * Returns null rather than throwing: an alias is an optimisation, and failing to
 * mint one must never fail a subscribe.
 */
export async function generateIngestAlias(
  prisma: PrismaClient,
  inboundAddress: string,
  tagSeed: string,
): Promise<string | null> {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const tag =
      attempt === 0 ? sanitizeTag(tagSeed) : `${sanitizeTag(tagSeed)}-${generateTagSuffix()}`;
    const candidate = formatIngestAlias(inboundAddress, tag);
    if (!candidate) return null;
    const existing = await prisma.subscription.findUnique({
      where: { ingestAddress: candidate },
      select: { id: true },
    });
    if (!existing) return candidate;
  }
  return null;
}
