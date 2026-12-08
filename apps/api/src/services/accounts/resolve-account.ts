import type { PrismaClient } from '@prisma/client';
import { normalizeInboundAddress } from './inbound-address.js';

export interface ResolvedAccount {
  accountId: string;
  userId: string;
  /** True when the hit came from a retired address inside its grace window. */
  viaRetiredAddress: boolean;
  /**
   * True when the match came from the SMTP envelope — the address the message
   * was actually *delivered* to — rather than a `To:`/`Cc:` header.
   *
   * This is a trust boundary, not a detail. Headers are written by the sender,
   * so a header match says only "the sender claims this is for that reader".
   * Callers may use a header match to attribute a delivery; they must not use
   * one to grant anything.
   */
  viaEnvelope: boolean;
}

export interface RecipientCandidates {
  /**
   * The SMTP envelope recipient. Trusted: the receiving MTA wrote it, and it is
   * the address the message was genuinely delivered to.
   */
  envelope?: string | null;
  /**
   * `To:`/`Cc:` header addresses, in order. Sender-controlled — anyone can put
   * anyone's address here.
   */
  headers?: (string | null | undefined)[];
}

export interface ResolveDeps {
  prisma: PrismaClient;
  now?: () => Date;
}

/**
 * Find the account a piece of inbound mail was delivered to.
 *
 * The envelope recipient is tried first, then the `To:`/`Cc:` headers — a list
 * sender routinely writes the list address into `To:` rather than the reader's.
 * They are separate parameters rather than one ordered array because the
 * difference between them is a trust boundary, and an array makes provenance a
 * matter of remembering which index meant what. The result carries
 * `viaEnvelope` so callers can act on it.
 *
 * Returns null rather than throwing on anything unexpected. A recipient that
 * resolves to no account is the overwhelmingly common case under master-mode
 * ingestion — mail arrives at the shared ingest address, which belongs to no
 * account — so a miss must be silent and let the caller fall through to
 * sender-based routing.
 */
export async function resolveAccountFromRecipient(
  deps: ResolveDeps,
  candidates: RecipientCandidates,
): Promise<ResolvedAccount | null> {
  const now = deps.now?.() ?? new Date();

  // Envelope first, so it wins any tie. Keep each address's position so
  // priority survives the query; duplicates keep their earliest position.
  const candidateList = [candidates.envelope, ...(candidates.headers ?? [])];
  const envelopeAddress = normalizeInboundAddress(candidates.envelope);

  const rank = new Map<string, number>();
  candidateList.forEach((candidate, index) => {
    const normalized = normalizeInboundAddress(candidate);
    if (normalized && !rank.has(normalized)) rank.set(normalized, index);
  });
  if (rank.size === 0) return null;

  const matches = await deps.prisma.accountAddress.findMany({
    where: { address: { in: [...rank.keys()] } },
    select: {
      address: true,
      accountId: true,
      retiredAt: true,
      graceUntil: true,
      account: { select: { id: true, userId: true, status: true, deletedAt: true } },
    },
  });

  // `IN` returns rows in whatever order the planner likes, so sorting back into
  // candidate order is what actually makes this envelope-first rather than
  // arbitrary. Easy to leave out; impossible to notice without a mixed match.
  //
  // Normalize the stored value before looking it up: `rank`'s keys come from
  // `normalizeInboundAddress`, which lowercases, but the column is CITEXT and
  // minted tokens draw from an alphabet including A–Z — so Postgres matches
  // case-insensitively and hands back the value *as stored*, mixed case. Keying
  // on the raw value missed on essentially every real address, `?? 0` flattened
  // every comparison, and the sort silently did nothing. Fixtures written in
  // lowercase hid it.
  const ordered = [...matches].sort(
    (a, b) => (rankOf(rank, a.address) ?? 0) - (rankOf(rank, b.address) ?? 0),
  );

  for (const match of ordered) {
    // A tombstone: the owning account was deleted, but the address stays
    // reserved so it is never re-issued. Nothing to deliver to.
    if (!match.accountId || !match.account) continue;
    if (match.account.deletedAt !== null) continue;
    if (match.account.status !== 'ACTIVE') continue;

    const retired = match.retiredAt !== null;
    // A retired address keeps routing until its grace window closes — that is
    // the whole point of rotation being survivable. Past it, it resolves to
    // nothing rather than to its old owner.
    if (retired && (!match.graceUntil || match.graceUntil.getTime() < now.getTime())) continue;

    return {
      accountId: match.accountId,
      userId: match.account.userId,
      viaRetiredAddress: retired,
      viaEnvelope:
        envelopeAddress !== null && normalizeInboundAddress(match.address) === envelopeAddress,
    };
  }

  return null;
}

/**
 * Look a stored address up in the candidate ranking.
 *
 * Stored values keep whatever case they were minted with; `rank` is keyed on
 * the normalized (lowercased, tag-stripped) form. Everything that crosses
 * between the two has to go through `normalizeInboundAddress`.
 */
function rankOf(rank: Map<string, number>, storedAddress: string): number | undefined {
  const normalized = normalizeInboundAddress(storedAddress);
  return normalized === null ? undefined : rank.get(normalized);
}
