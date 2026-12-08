import type { PrismaClient } from '@prisma/client';
import type { LibraryListResponse } from '../schemas/issues.js';
import { IssueNotFoundError, buildIssueListItems, readableEditionWhere } from './issues-service.js';

/**
 * Keeping an edition — the durable half of "saved".
 *
 * Saving is transient: `deriveState` projects an edition to the newest of its
 * lifecycle events, so archiving or snoozing something you saved silently
 * un-saves it, and Library's "Saved" shelf is a view of that same transient
 * state. Before this, "move it to my library" had nothing to move anything
 * *into* — every readable edition is already in Library, so the action would
 * have been a no-op on a set the reader was already looking at.
 *
 * Keeping is an explicit, separate act that survives every later event. It is
 * deliberately **not** wired into `UserIssueEvent`: putting it there would make
 * it just another lifecycle state, which is the exact property that made saving
 * unable to carry this meaning.
 */
export interface LibraryDependencies {
  prisma: PrismaClient;
}

/**
 * The gate. A reader may only keep an edition they can actually read, and
 * "can read" is the same rule the rest of the app uses: the readable-edition
 * predicate **plus** a live subscription to its sender. Checked here rather
 * than trusted from the caller, and a miss is a 404 like every other issue
 * read — never a 403, which would confirm the edition exists.
 */
async function assertReadable(
  prisma: PrismaClient,
  userId: string,
  issueId: string,
): Promise<void> {
  const issue = await prisma.newsletterIssue.findFirst({
    where: { id: issueId, ...readableEditionWhere(userId) },
    select: { senderId: true },
  });
  if (!issue) throw new IssueNotFoundError();

  const subscription = await prisma.subscription.findFirst({
    where: { userId, senderId: issue.senderId },
    select: { id: true },
  });
  if (!subscription) throw new IssueNotFoundError();
}

/** Keep an edition. Idempotent — keeping twice is keeping once. */
export async function addToLibrary(
  deps: LibraryDependencies,
  userId: string,
  issueId: string,
): Promise<{ addedAt: string }> {
  await assertReadable(deps.prisma, userId, issueId);
  const row = await deps.prisma.libraryItem.upsert({
    where: { userId_issueId: { userId, issueId } },
    // A second keep must not move the item to the top of the shelf: the reader
    // filed it once, and re-filing is not a new decision.
    update: {},
    create: { userId, issueId },
    select: { addedAt: true },
  });
  return { addedAt: row.addedAt.toISOString() };
}

/**
 * Un-keep an edition. Also idempotent, and scoped by `userId` so one reader can
 * never remove another's row. Undo runs through here.
 */
export async function removeFromLibrary(
  deps: LibraryDependencies,
  userId: string,
  issueId: string,
): Promise<{ removed: boolean }> {
  const { count } = await deps.prisma.libraryItem.deleteMany({ where: { userId, issueId } });
  return { removed: count > 0 };
}

/**
 * The Kept shelf: newest kept first.
 *
 * Reuses `buildIssueListItems`, so a kept edition serializes identically to an
 * inbox row and carries the readable-edition + not-muted predicates and the
 * subscription check. An edition kept and later unsubscribed from therefore
 * drops out of the shelf rather than lingering as a row that 404s when opened.
 */
export async function listLibrary(
  deps: LibraryDependencies,
  userId: string,
  limit: number,
): Promise<LibraryListResponse> {
  const rows = await deps.prisma.libraryItem.findMany({
    where: { userId },
    orderBy: { addedAt: 'desc' },
    take: limit,
    select: { issueId: true, addedAt: true },
  });
  if (rows.length === 0) return { items: [] };

  const items = await buildIssueListItems(
    deps,
    userId,
    rows.map((r) => r.issueId),
  );
  const addedAtById = new Map(rows.map((r) => [r.issueId, r.addedAt]));
  return {
    items: items.map((item) => ({
      ...item,
      keptAt: (addedAtById.get(item.id) ?? new Date(0)).toISOString(),
    })),
  };
}
