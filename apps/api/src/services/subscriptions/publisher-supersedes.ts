/**
 * Which of a reader's senders are superseded by publisher delivery.
 *
 * ## The duplicate this prevents
 *
 * A publication a reader gets by email can also be seeded from RSS, and the two
 * copies are **different rows under different senders**: the RSS copy hangs off
 * the synthetic `feed+<slug>@discovered.flimsi.local` sender, the emailed copy
 * off the publisher's real sending domain. That split is deliberate — re-pointing
 * the single subscription at the real sender measured inbox 8 → 1 on a real
 * database, because the RSS back catalogue hangs off the discovery row.
 *
 * So once the publisher is mailing a reader directly, that reader has two
 * subscriptions for one publication and sees each edition twice.
 *
 * ## Why suppression, not merging
 *
 * Merging the rows is not available. A personalized emailed copy carries
 * `deliveredToUserId`; the RSS copy is global (`null`). Folding the emailed body
 * into the shared RSS row would publish one reader's personalized edition — their
 * name, referral code, and `List-Unsubscribe` link, which for many ESPs is
 * authority to change their subscription — to every subscriber of that sender.
 * Folding the other way would hide a carried edition from everyone else.
 *
 * Either direction breaks the sealed box. So this suppresses **per reader**, at
 * the read layer, and touches nothing shared.
 *
 * ## Why `sourceId` is the anchor, not the domain
 *
 * `upsertSender` sets a sender's `domain` from the `From:` header, so every
 * Substack publication shares `substack.com`. Matching the discovery sender to
 * the real one by domain would collapse the whole platform onto one publication
 * and suppress the wrong editions. `NewsletterSource` is the per-publication
 * catalog row, and the alias-delivery path copies `sourceId` across to the second
 * subscription, so it is the one link that means "same publication".
 *
 * A `PUBLISHER` subscription with no `sourceId` suppresses nothing. That is the
 * safe default: showing a duplicate is a smaller failure than hiding an edition.
 *
 * Every row read here belongs to `userId`, so this can never affect what another
 * reader sees. It is a filter over one person's own subscriptions.
 */
import type { PrismaClient } from '@prisma/client';

export interface SupersedesDeps {
  prisma: PrismaClient;
}

/** A feed sender, and the moment its editions started being duplicates. */
export interface SupersededSender {
  senderId: string;
  /** Suppress this sender's editions received at or after this instant. */
  since: Date;
}

/**
 * Which feed senders are superseded for this reader, and from when.
 *
 * ## The cutoff is the whole point — do not drop it
 *
 * Suppressing a feed sender outright destroys the reader's **back catalogue**.
 * The RSS editions seeded at subscribe time are the only thing in the inbox
 * before the publisher's first email arrives, and hiding them the moment
 * delivery flips is the `inbox 8 → 1` regression that `email-ingestion-worker`
 * already documents and `alias-handed-to-owner.test.ts` pins with
 * "keeps the reader's feed back catalogue when the first email arrives".
 *
 * That test caught exactly this. An unconditional suppression is not a smaller
 * version of the right fix — it is the old bug wearing a new hat.
 *
 * So the cutoff is `provisionUpdatedAt` on the `PUBLISHER` subscription: the
 * instant we recorded that the publisher mails this reader. Editions from before
 * it are history nobody else is going to deliver. Editions from at-or-after it
 * are the duplicates.
 *
 * A `PUBLISHER` subscription with no `provisionUpdatedAt` suppresses nothing —
 * without a cutoff we cannot tell duplicate from back catalogue, and showing a
 * duplicate is the smaller failure.
 *
 * Returns `[]` for the overwhelmingly common case (no `PUBLISHER` subscription),
 * so callers can skip the filter entirely.
 */
export async function supersededSendersFor(
  deps: SupersedesDeps,
  userId: string,
): Promise<SupersededSender[]> {
  const subs = await deps.prisma.subscription.findMany({
    where: { userId, sourceId: { not: null } },
    select: { senderId: true, sourceId: true, deliverySource: true, provisionUpdatedAt: true },
  });

  const cutoffBySource = new Map<string, Date>();
  const publisherSenderIdsBySource = new Map<string, string[]>();
  for (const s of subs) {
    if (s.deliverySource !== 'PUBLISHER' || !s.provisionUpdatedAt) continue;
    const key = s.sourceId as string;
    const existing = cutoffBySource.get(key);
    // Earliest wins: once any publisher route was live, later editions from the
    // feed are duplicates of it.
    if (!existing || s.provisionUpdatedAt < existing) {
      cutoffBySource.set(key, s.provisionUpdatedAt);
    }
    publisherSenderIdsBySource.set(key, [
      ...(publisherSenderIdsBySource.get(key) ?? []),
      s.senderId,
    ]);
  }
  if (cutoffBySource.size === 0) return [];

  // Once the publisher route is *proven*, the feed back catalogue is redundant
  // and the cutoff can go.
  //
  // The cutoff exists so the first email does not empty the inbox — that is the
  // `inbox 8 -> 1` regression, and it must keep holding. But it holds forever
  // today, so a reader who has been getting the real thing for months still
  // scrolls past the excerpt copies that preceded it. Measured on production:
  // Morning Brew, 48 feed items averaging 68s of reading, against a 564s email.
  //
  // Two delivered editions is the threshold, and it is chosen rather than
  // discovered: one edition can be a welcome mail or a fluke, two is a route
  // that works. At one, nothing changes, which is exactly the case
  // `alias-handed-to-owner.test.ts` pins.
  const proven = await provenSources(deps, publisherSenderIdsBySource);
  for (const sourceId of proven) {
    cutoffBySource.set(sourceId, new Date(0));
  }

  const out: SupersededSender[] = [];
  for (const s of subs) {
    if (s.deliverySource === 'PUBLISHER') continue;
    const since = cutoffBySource.get(s.sourceId as string);
    if (since) out.push({ senderId: s.senderId, since });
  }
  return out;
}

/** How many delivered editions make a publisher route proven rather than lucky. */
export const PROVEN_PUBLISHER_EDITIONS = 2;

/**
 * Which of these sources have had at least `PROVEN_PUBLISHER_EDITIONS` editions
 * delivered on their publisher sender.
 *
 * One `groupBy` for every candidate sender rather than a query per source, so a
 * reader with many publisher routes does not turn an inbox listing into an N+1.
 */
async function provenSources(
  deps: SupersedesDeps,
  publisherSenderIdsBySource: Map<string, string[]>,
): Promise<Set<string>> {
  const senderIds = [...new Set([...publisherSenderIdsBySource.values()].flat())];
  if (senderIds.length === 0) return new Set();

  const counts = await deps.prisma.newsletterIssue.groupBy({
    by: ['senderId'],
    where: { senderId: { in: senderIds } },
    _count: { _all: true },
  });
  const bySender = new Map(counts.map((c) => [c.senderId, c._count._all]));

  const proven = new Set<string>();
  for (const [sourceId, ids] of publisherSenderIdsBySource) {
    const total = ids.reduce((sum, id) => sum + (bySender.get(id) ?? 0), 0);
    if (total >= PROVEN_PUBLISHER_EDITIONS) proven.add(sourceId);
  }
  return proven;
}

/**
 * The same question asked from the feed-refresh side: of these subscribers to a
 * discovery sender, which already get this publication from the publisher?
 *
 * The suppression added in #446 was necessary but **not sufficient**, for the
 * same sender-split reason. It tested `deliverySource` on the discovery sender's
 * own subscription — but in the real flow that row stays `RSS` and a *separate*
 * subscription, on the publisher's real sender, is the one that becomes
 * `PUBLISHER`. So the check never fired for the case it was written for.
 *
 * One query for the whole subscriber list rather than one per reader, so a
 * publication with many subscribers does not turn a refresh into an N+1.
 */
export async function supersededUserIdsForSender(
  deps: SupersedesDeps,
  candidates: Array<{ userId: string; sourceId: string | null }>,
): Promise<Set<string>> {
  const withSource = candidates.filter(
    (c): c is { userId: string; sourceId: string } => c.sourceId !== null,
  );
  if (withSource.length === 0) return new Set();

  const rows = await deps.prisma.subscription.findMany({
    where: {
      deliverySource: 'PUBLISHER',
      userId: { in: [...new Set(withSource.map((c) => c.userId))] },
      sourceId: { in: [...new Set(withSource.map((c) => c.sourceId))] },
    },
    select: { userId: true, sourceId: true },
  });

  const publisherPairs = new Set(rows.map((r) => `${r.userId} ${r.sourceId}`));
  return new Set(
    withSource.filter((c) => publisherPairs.has(`${c.userId} ${c.sourceId}`)).map((c) => c.userId),
  );
}
