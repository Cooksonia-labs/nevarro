import { type PrismaClient, UserIssueEventType } from '@prisma/client';

/**
 * "Which editions has this reader saved, newest save first?"
 *
 * This is deliberately its own module because the answer is subtler than the
 * `filter: 'saved'` list, and two surfaces now need exactly the same answer:
 * the weekly saved-issues email and the Recently saved rail on Home.
 *
 * Two rules carry the meaning, both inherited from `saved-digest-service.ts`
 * where this logic first appeared:
 *
 * - **Deduplicated by issue.** `UserIssueEvent` is an append-only log, so saving
 *   the same edition twice writes two rows. The newest save wins, because that
 *   is the one that put it back on the reader's mind.
 * - **A later `ARCHIVED` event cancels the save.** Archiving is how a reader
 *   says "done with this". Compared by **timestamp rather than mere presence**,
 *   so re-saving something previously archived still counts.
 *
 * Note what this is *not*: it is not `issues-service`'s `deriveState`, which
 * collapses an edition to one mutually-exclusive state from its newest
 * lifecycle event. That is the right answer for the inbox and the wrong one
 * here — it is also why `useIssues({filter:'saved'})` cannot back a rail:
 * `applyFilter` runs *after* the page is fetched and ordered by `receivedAt`,
 * so it returns "saved editions among the most recently *received* page",
 * ordered by arrival, with no record of when the save happened.
 */
export interface SavedIssueRef {
  issueId: string;
  savedAt: Date;
}

/**
 * How many raw save events one call inspects.
 *
 * Saves are deduplicated and archive-cancelled *after* the read, so the bound
 * is on events rather than results: a reader who saved and then archived a very
 * large number of editions could see fewer rows than `limit`. At 200 events
 * that needs ~190 archived saves ahead of the ones still live, which no rail
 * depth makes plausible. The alternative — an unbounded scan of a reader's
 * whole save history on every Home render — is a worse trade.
 */
const MAX_EVENTS_SCANNED = 200;

export interface SavedIssueQuery {
  /** Only saves at or after this instant. The weekly email passes its window. */
  since?: Date;
  /** Only saves at or before this instant. */
  until?: Date;
  /** Cap the returned refs. Applied *after* cancellation, never before. */
  limit?: number;
}

export async function listSavedIssueRefs(
  prisma: PrismaClient,
  userId: string,
  query: SavedIssueQuery = {},
): Promise<SavedIssueRef[]> {
  const occurredAt =
    query.since || query.until
      ? {
          ...(query.since ? { gte: query.since } : {}),
          ...(query.until ? { lte: query.until } : {}),
        }
      : undefined;

  const saves = await prisma.userIssueEvent.findMany({
    where: {
      userId,
      eventType: UserIssueEventType.SAVED,
      ...(occurredAt ? { occurredAt } : {}),
    },
    orderBy: { occurredAt: 'desc' },
    take: MAX_EVENTS_SCANNED,
    select: { issueId: true, occurredAt: true },
  });
  if (saves.length === 0) return [];

  // `saves` is already newest-first, so the first row for an id is the one to keep.
  const newestSave = new Map<string, Date>();
  for (const save of saves) {
    if (!newestSave.has(save.issueId)) newestSave.set(save.issueId, save.occurredAt);
  }

  const archives = await prisma.userIssueEvent.findMany({
    where: {
      userId,
      eventType: UserIssueEventType.ARCHIVED,
      issueId: { in: [...newestSave.keys()] },
    },
    orderBy: { occurredAt: 'desc' },
    select: { issueId: true, occurredAt: true },
  });
  const newestArchive = new Map<string, Date>();
  for (const archive of archives) {
    if (!newestArchive.has(archive.issueId)) newestArchive.set(archive.issueId, archive.occurredAt);
  }

  const refs: SavedIssueRef[] = [];
  for (const [issueId, savedAt] of newestSave) {
    const archived = newestArchive.get(issueId);
    if (archived && archived.getTime() > savedAt.getTime()) continue;
    refs.push({ issueId, savedAt });
  }
  // Map iteration preserves insertion order, which is the newest-save-first
  // order of `saves` — so the slice takes the most recently saved.
  return query.limit === undefined ? refs : refs.slice(0, query.limit);
}
