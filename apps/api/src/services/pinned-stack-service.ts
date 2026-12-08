/**
 * The one Stack a reader pins to the top of their Home.
 *
 * Stacks live two clicks away in the rail, which is right for browsing and wrong
 * for the collection someone is actively working through. Pinning puts that one
 * above everything else on the reading Home, where they already are.
 *
 * **Exactly one, deliberately.** The pin is a nullable FK on `users`, so "at
 * most one pinned stack" is a database guarantee rather than something this
 * module has to keep true. A list of pinned stacks would just be Stacks-space
 * with extra steps and would push the actual reading below the fold — the whole
 * point of Home.
 */

import type { PrismaClient } from '@prisma/client';
import {
  StackNotFoundError,
  STACK_CARD_INCLUDE,
  toStackSummary,
  type StacksDeps,
  type StackSummary,
} from './stacks-service.js';

/**
 * A stack the reader is allowed to pin: one they own, or one they saved.
 *
 * Not "any public stack". Pinning something you haven't saved would put a
 * collection on your Home that can vanish from under you the moment its owner
 * makes it private, and the fix (save it first) is one click the UI already
 * offers. Ownership is checked here rather than trusted from the caller, so a
 * guessed id can't pin a stranger's private stack.
 */
async function assertPinnable(
  prisma: PrismaClient,
  userId: string,
  stackId: string,
): Promise<void> {
  const stack = await prisma.stack.findFirst({
    where: {
      id: stackId,
      OR: [{ ownerId: userId }, { saves: { some: { userId } } }],
    },
    select: { id: true },
  });
  // 404 rather than 403, matching every other stack read: a non-owner must not
  // be able to tell someone else's stack exists.
  if (!stack) throw new StackNotFoundError();
}

/**
 * The reader's pinned stack, or null.
 *
 * Re-reads the stack through `assertPinnable` rather than trusting the FK alone.
 * The column survives events that should end the pin — the owner flipping a
 * shared stack back to PRIVATE, or the reader unsaving it — and neither of those
 * nulls the FK the way a delete does. Returning null here means Home simply
 * stops showing it, which is the honest outcome; the stale row is harmless and
 * gets cleared the next time the reader pins something else.
 */
export async function getPinnedStack(
  deps: StacksDeps,
  userId: string,
): Promise<StackSummary | null> {
  const user = await deps.prisma.user.findUnique({
    where: { id: userId },
    select: { pinnedStackId: true },
  });
  if (!user?.pinnedStackId) return null;

  const stack = await deps.prisma.stack.findFirst({
    where: {
      id: user.pinnedStackId,
      OR: [{ ownerId: userId }, { saves: { some: { userId } } }],
    },
    include: STACK_CARD_INCLUDE,
  });
  return stack ? toStackSummary(stack) : null;
}

/**
 * Pin a stack to the top of Home, or unpin whatever is there.
 *
 * `stackId: null` is the unpin path, so the client has one endpoint and one
 * mental model instead of a POST/DELETE pair whose DELETE has nothing to name.
 */
export async function setPinnedStack(
  deps: StacksDeps,
  userId: string,
  stackId: string | null,
): Promise<StackSummary | null> {
  if (stackId === null) {
    await deps.prisma.user.update({ where: { id: userId }, data: { pinnedStackId: null } });
    return null;
  }

  await assertPinnable(deps.prisma, userId, stackId);
  await deps.prisma.user.update({ where: { id: userId }, data: { pinnedStackId: stackId } });
  return getPinnedStack(deps, userId);
}
