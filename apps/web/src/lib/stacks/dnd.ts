import { closestCenter, pointerWithin, rectIntersection } from '@dnd-kit/core';
import type { CollisionDetection } from '@dnd-kit/core';
import type { AddStackItemInput, IssueListItem, SubscriptionListItem } from '@nevarro/api-client';

/**
 * Collision detection for dropping a newsletter onto a stack card.
 *
 * `pointerWithin` alone is the obvious choice for cards in a grid — a
 * nearest-centre match will happily claim a drop that never actually reached a
 * card. But it resolves against the pointer's coordinates, and a **keyboard**
 * drag has none: it returns an empty list every time, so a reader lifting with
 * Space and moving with the arrow keys could never drop on anything.
 *
 * So: the pointer's own answer when there is a pointer, then rectangle overlap,
 * and only if nothing overlaps at all, the nearest card.
 */
export const stackCollisionDetection: CollisionDetection = (args) => {
  const byPointer = pointerWithin(args);
  if (byPointer.length > 0) return byPointer;
  const overlapping = rectIntersection(args);
  return overlapping.length > 0 ? overlapping : closestCenter(args);
};

/**
 * Drag identities for the Stacks surfaces.
 *
 * One `DndContext` per surface handles two different gestures — reordering a
 * stack's items, and dropping one of your newsletters into a stack — so the ids
 * are namespaced and `onDragEnd` reads the namespace rather than guessing from
 * whichever collection happens to contain the id. dnd-kit ids are
 * `string | number`, hence the parse rather than a cast.
 */
export type DragKind = 'subscription' | 'stack-item' | 'stack' | 'issue' | 'catalog';

const PREFIX: Record<DragKind, string> = {
  subscription: 'sub:',
  'stack-item': 'item:',
  stack: 'stack:',
  issue: 'issue:',
  catalog: 'catalog:',
};

export const subscriptionDragId = (senderId: string): string => `${PREFIX.subscription}${senderId}`;
export const stackItemDragId = (itemId: string): string => `${PREFIX['stack-item']}${itemId}`;
export const stackDropId = (stackId: string): string => `${PREFIX.stack}${stackId}`;
export const issueDragId = (issueId: string): string => `${PREFIX.issue}${issueId}`;
/** Keyed on domain: a catalog result has no sender until someone subscribes. */
export const catalogDragId = (domain: string): string => `${PREFIX.catalog}${domain}`;

/**
 * Kinds whose payload is "a newsletter to put in a stack".
 *
 * Three things can be dragged into a stack and they arrive from different
 * places — one you subscribe to, a read in your Library, and now a result from
 * the catalog you have never seen before. They all carry the same
 * `AddStackItemInput`, so a drop handler should ask *is this a newsletter*
 * rather than enumerate the sources and quietly ignore the one it forgot.
 * `stack-item` is deliberately excluded: that is a reorder, not an add.
 */
export function isNewsletterDrag(kind: DragKind | undefined): boolean {
  return kind === 'subscription' || kind === 'catalog' || kind === 'issue';
}

/** The droppable that stands for "this stack's item list" on the detail page. */
export const STACK_ITEM_LIST_DROP_ID = 'stack-item-list';

export function parseDragId(
  raw: string | number | null | undefined,
): { kind: DragKind; id: string } | null {
  if (typeof raw !== 'string') return null;
  for (const kind of Object.keys(PREFIX) as DragKind[]) {
    const prefix = PREFIX[kind];
    if (raw.startsWith(prefix)) return { kind, id: raw.slice(prefix.length) };
  }
  return null;
}

/**
 * A subscription, as the stack-item upsert wants it.
 *
 * A `StackItem` is keyed on `@@unique([stackId, domain])`, so the domain is the
 * identity and everything else is denormalized detail. The subscriptions list
 * carries no description / signup URL / platform, and those fields are nullish
 * in the request schema — so they are **omitted**, not sent as null, which would
 * clobber facts an earlier add had discovered about the same domain.
 */
export function stackItemInputFor(sub: SubscriptionListItem): AddStackItemInput {
  return {
    domain: sub.senderDomain,
    name: sub.senderName,
    senderId: sub.senderId,
    ...(sub.category ? { category: sub.category } : {}),
  };
}

/**
 * Synthetic senders — web clips (`web-clips+<user>@web-clips.flimsi.local`) and
 * the per-user welcome sender (`team+<user>@welcome.flimsi.local`) — are
 * per-account plumbing, not publications. A stack of them would be a stack of
 * one reader's private rows, so they are not draggable.
 */
export function isStackableSender(domain: string): boolean {
  return !domain.toLowerCase().endsWith('.flimsi.local');
}

/**
 * An edition from the Library, as the stack-item upsert wants it.
 *
 * **A stack collects newsletters, not editions** — `StackItem` is keyed
 * `@@unique([stackId, domain])` and has no issue column. So dragging an edition
 * in adds *the publication it came from*, which is what the surface is for:
 * "this is worth reading — keep the newsletter". Dropping two editions from the
 * same publication is the same idempotent upsert twice, not a duplicate row.
 *
 * Every `IssueListItem` already carries its full `sender`, so this needs no
 * extra fetch and no schema change.
 */
export function stackItemInputForIssue(issue: IssueListItem): AddStackItemInput {
  return {
    domain: issue.sender.domain,
    name: issue.sender.fromName,
    senderId: issue.sender.id,
    ...(issue.sender.category ? { category: issue.sender.category } : {}),
  };
}

/**
 * The same edition, pinned as *itself* rather than as its publication.
 *
 * Sends only `issueId` beyond the publication fields: the server reads the
 * subject and the publisher URL off the issue and authorizes the id against
 * your subscription, so a client cannot label a row with text of its choosing
 * or pin an edition it cannot read. `name` stays the publication, because a
 * pinned edition still wants to say where it came from — the subject arrives
 * as `title`.
 */
export function editionItemInputForIssue(issue: IssueListItem): AddStackItemInput {
  return { ...stackItemInputForIssue(issue), issueId: issue.id };
}
