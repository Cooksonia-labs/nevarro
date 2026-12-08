/**
 * User-curated newsletter "Stacks" — a named, ordered list of newsletters the
 * user assembles ("My AI newsletter stack"). Personal curation today; the
 * `token`/`visibility` columns are already in place for the later sharing +
 * social-discovery phases.
 *
 * Every read/write is scoped by `ownerId`, and a miss throws `StackNotFoundError`
 * (→ 404) rather than 403 so we never reveal that someone else's stack exists.
 */

import type { Prisma, PrismaClient, Stack, StackItem } from '@prisma/client';
import type { Config } from '../config.js';
import { PlanLimitReachedError } from '../core/plan-limits.js';
import { generateShareToken } from './share-service.js';
import { subscribeUserToSource } from './subscriptions/subscription-manager.js';
import type { SignedUrlSigner } from './r2.js';
import type { DnsLookup } from './url-guard.js';
import type { AddStackItemBody, CreateStackBody, UpdateStackBody } from '../schemas/stacks.js';

export class StackNotFoundError extends Error {
  constructor() {
    super('Stack not found');
    this.name = 'StackNotFoundError';
  }
}

/** Newsletters shown per stack card before "+N more". */
const CARD_PREVIEW = 4;

export interface StacksDeps {
  prisma: PrismaClient;
}

/** Extra deps only the "Subscribe to all" path needs. Subscribing goes through
 *  the same provisioned manager every other surface uses, which needs `config`
 *  (for the signup bridge) and the R2 signer (to store seeded issue bodies). */
export interface SubscribeStackDeps extends StacksDeps {
  config?: Config;
  signer?: SignedUrlSigner;
  seedFetch?: typeof fetch;
  seedDnsLookup?: DnsLookup;
  proxyBase?: string;
}

export interface StackItemDto {
  id: string;
  /** NEWSLETTER = the publication. EDITION = one pinned read from it. */
  kind: 'NEWSLETTER' | 'EDITION';
  domain: string;
  name: string;
  description: string | null;
  signupUrl: string | null;
  platform: string | null;
  category: string | null;
  senderId: string | null;
  /**
   * The pinned edition, for EDITION rows. This type is owner-facing only —
   * `PublicStackItem` has no such field, and a public viewer gets `title` and
   * `url` instead. Holding an issue id grants nothing regardless: reading an
   * edition is authorized by a subscription to its sender, never by an id.
   */
  issueId: string | null;
  /** The edition's subject. Denormalized, so a shared stack still reads. */
  title: string | null;
  /** The publisher's canonical URL, when the edition has one. */
  url: string | null;
  note: string | null;
  position: number;
}

export interface StackSummary {
  id: string;
  title: string;
  description: string | null;
  coverEmoji: string | null;
  visibility: 'PRIVATE' | 'UNLISTED' | 'PUBLIC';
  token: string;
  itemCount: number;
  updatedAt: string;
  /** First few item domains, for stacked favicons on the grid card. */
  previewDomains: string[];
}

export interface StackDetail {
  id: string;
  title: string;
  description: string | null;
  coverEmoji: string | null;
  visibility: 'PRIVATE' | 'UNLISTED' | 'PUBLIC';
  token: string;
  itemCount: number;
  updatedAt: string;
  items: StackItemDto[];
}

/** Owner-facing projection only — `getPublicStack` builds `PublicStackItem`
 *  separately, and that type has no `issueId` at all. */
function toItemDto(item: StackItem): StackItemDto {
  return {
    id: item.id,
    kind: item.kind,
    domain: item.domain,
    name: item.name,
    description: item.description,
    signupUrl: item.signupUrl,
    platform: item.platform,
    category: item.category,
    senderId: item.senderId,
    issueId: item.issueId,
    title: item.title,
    url: item.url,
    note: item.note,
    position: item.position,
  };
}

function toDetail(stack: Stack, items: StackItem[]): StackDetail {
  return {
    id: stack.id,
    title: stack.title,
    description: stack.description,
    coverEmoji: stack.coverEmoji,
    visibility: stack.visibility,
    token: stack.token,
    itemCount: stack.itemCount,
    updatedAt: stack.updatedAt.toISOString(),
    items: items.map(toItemDto),
  };
}

/** Load an owned stack + its ordered items, or throw. */
async function loadOwnedStack(
  prisma: PrismaClient,
  userId: string,
  stackId: string,
): Promise<{ stack: Stack; items: StackItem[] }> {
  const stack = await prisma.stack.findFirst({ where: { id: stackId, ownerId: userId } });
  if (!stack) throw new StackNotFoundError();
  const items = await prisma.stackItem.findMany({
    where: { stackId },
    orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
  });
  return { stack, items };
}

/** Keep `itemCount` in sync with the actual rows (recompute, never drift). */
async function syncItemCount(prisma: PrismaClient, stackId: string): Promise<number> {
  const itemCount = await prisma.stackItem.count({ where: { stackId } });
  await prisma.stack.update({ where: { id: stackId }, data: { itemCount } });
  return itemCount;
}

/**
 * The `include` a stack card needs — the first few item domains for the stacked
 * favicons. Exported so every surface that renders a `StackSummary` fetches the
 * same shape; pair it with `toStackSummary`.
 */
export const STACK_CARD_INCLUDE = {
  items: {
    orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
    take: CARD_PREVIEW,
    select: { domain: true },
  },
} satisfies Prisma.StackInclude;

/** Map a stack loaded with `STACK_CARD_INCLUDE` to its grid-card DTO. */
export function toStackSummary(stack: Stack & { items: { domain: string }[] }): StackSummary {
  return {
    id: stack.id,
    title: stack.title,
    description: stack.description,
    coverEmoji: stack.coverEmoji,
    visibility: stack.visibility,
    token: stack.token,
    itemCount: stack.itemCount,
    updatedAt: stack.updatedAt.toISOString(),
    previewDomains: stack.items.map((i) => i.domain),
  };
}

export async function listStacks(deps: StacksDeps, userId: string): Promise<StackSummary[]> {
  const stacks = await deps.prisma.stack.findMany({
    where: { ownerId: userId },
    orderBy: { updatedAt: 'desc' },
    include: STACK_CARD_INCLUDE,
  });
  return stacks.map(toStackSummary);
}

export async function getStack(
  deps: StacksDeps,
  userId: string,
  stackId: string,
): Promise<StackDetail> {
  const { stack, items } = await loadOwnedStack(deps.prisma, userId, stackId);
  return toDetail(stack, items);
}

/**
 * Create a stack, respecting the caller's allowance.
 *
 * `limit` is `null` for unlimited (a Pro account, or `PLAN_ENFORCEMENT` off) and
 * a count otherwise. The count runs inside the same call rather than in a route
 * preHandler because the guard needs the *current* number of stacks, which only
 * this layer knows.
 */
export async function createStack(
  deps: StacksDeps,
  userId: string,
  body: CreateStackBody,
  limit: number | null = null,
): Promise<StackDetail> {
  if (limit !== null) {
    const owned = await deps.prisma.stack.count({ where: { ownerId: userId } });
    if (owned >= limit) throw new PlanLimitReachedError(limit);
  }
  const stack = await deps.prisma.stack.create({
    data: {
      ownerId: userId,
      title: body.title,
      description: body.description ?? null,
      coverEmoji: body.coverEmoji ?? null,
      token: generateShareToken(),
    },
  });
  return toDetail(stack, []);
}

export async function updateStack(
  deps: StacksDeps,
  userId: string,
  stackId: string,
  body: UpdateStackBody,
): Promise<StackDetail> {
  await loadOwnedStack(deps.prisma, userId, stackId);
  await deps.prisma.stack.update({
    where: { id: stackId },
    data: {
      ...(body.title !== undefined ? { title: body.title } : {}),
      ...(body.description !== undefined ? { description: body.description ?? null } : {}),
      ...(body.coverEmoji !== undefined ? { coverEmoji: body.coverEmoji ?? null } : {}),
      ...(body.visibility !== undefined ? { visibility: body.visibility } : {}),
    },
  });
  const { stack, items } = await loadOwnedStack(deps.prisma, userId, stackId);
  return toDetail(stack, items);
}

export async function deleteStack(
  deps: StacksDeps,
  userId: string,
  stackId: string,
): Promise<void> {
  // Scope the delete by ownerId so one user can't delete another's stack.
  const result = await deps.prisma.stack.deleteMany({ where: { id: stackId, ownerId: userId } });
  if (result.count === 0) throw new StackNotFoundError();
}

/**
 * Which edition a reader may pin, and what we are allowed to copy off it.
 *
 * **This is the authorization boundary for edition items.** Without it, anyone
 * could pin any issue id and the subject line of another reader's personalized
 * edition would come back to them in their own stack. The rule is the same one
 * `getIssueDetail` uses — a subscription to the sender, and either a shared
 * edition or one delivered to you — and a miss is a 404, never a 403, so the
 * endpoint does not confirm that an id exists.
 */
async function loadPinnableIssue(
  prisma: StacksDeps['prisma'],
  userId: string,
  issueId: string,
): Promise<{ subject: string; sourceUrl: string | null }> {
  const issue = await prisma.newsletterIssue.findFirst({
    where: {
      id: issueId,
      OR: [{ deliveredToUserId: null }, { deliveredToUserId: userId }],
      sender: { subscriptions: { some: { userId, status: { not: 'UNSUBSCRIBED' } } } },
    },
    select: { subject: true, sourceUrl: true },
  });
  if (!issue) throw new StackNotFoundError();
  return issue;
}

export async function addStackItem(
  deps: StacksDeps,
  userId: string,
  stackId: string,
  body: AddStackItemBody,
): Promise<StackDetail> {
  await loadOwnedStack(deps.prisma, userId, stackId);

  // Row identity: the domain for a publication, the issue for a pinned edition.
  // Several editions of one publication share a domain, so keying editions on
  // the domain would let the first one block every one after it.
  const isEdition = body.issueId != null;
  const pinned = isEdition
    ? await loadPinnableIssue(deps.prisma, userId, body.issueId as string)
    : null;
  const itemKey = isEdition ? `issue:${body.issueId}` : body.domain;

  // New items land at the end; re-adding the same key updates it in place.
  const last = await deps.prisma.stackItem.findFirst({
    where: { stackId },
    orderBy: { position: 'desc' },
    select: { position: true },
  });
  const nextPosition = (last?.position ?? -1) + 1;

  // The subject and URL are read off the issue, never taken from the request:
  // the client should not be able to write arbitrary text onto a row that
  // claims to be a specific edition.
  const editionFields = pinned
    ? {
        kind: 'EDITION' as const,
        issueId: body.issueId ?? null,
        title: pinned.subject,
        url: pinned.sourceUrl,
      }
    : { kind: 'NEWSLETTER' as const, issueId: null, title: null, url: null };

  await deps.prisma.stackItem.upsert({
    where: { stackId_itemKey: { stackId, itemKey } },
    update: {
      name: body.name,
      description: body.description ?? null,
      signupUrl: body.signupUrl ?? null,
      platform: body.platform ?? null,
      category: body.category ?? null,
      ...editionFields,
      ...(body.senderId ? { senderId: body.senderId } : {}),
      ...(body.note !== undefined ? { note: body.note ?? null } : {}),
    },
    create: {
      stackId,
      itemKey,
      domain: body.domain,
      name: body.name,
      description: body.description ?? null,
      signupUrl: body.signupUrl ?? null,
      platform: body.platform ?? null,
      category: body.category ?? null,
      senderId: body.senderId ?? null,
      note: body.note ?? null,
      position: nextPosition,
      ...editionFields,
    },
  });
  await syncItemCount(deps.prisma, stackId);

  const { stack, items } = await loadOwnedStack(deps.prisma, userId, stackId);
  return toDetail(stack, items);
}

export async function removeStackItem(
  deps: StacksDeps,
  userId: string,
  stackId: string,
  itemId: string,
): Promise<StackDetail> {
  await loadOwnedStack(deps.prisma, userId, stackId);
  const result = await deps.prisma.stackItem.deleteMany({ where: { id: itemId, stackId } });
  if (result.count === 0) throw new StackNotFoundError();
  await syncItemCount(deps.prisma, stackId);

  const { stack, items } = await loadOwnedStack(deps.prisma, userId, stackId);
  return toDetail(stack, items);
}

export async function reorderStackItems(
  deps: StacksDeps,
  userId: string,
  stackId: string,
  itemIds: string[],
): Promise<StackDetail> {
  const { items } = await loadOwnedStack(deps.prisma, userId, stackId);
  const owned = new Set(items.map((i) => i.id));

  // Apply the caller's order to ids that actually belong to the stack; any
  // items the caller omitted keep their relative order after the listed ones.
  const ordered = itemIds.filter((id) => owned.has(id));
  const trailing = items.map((i) => i.id).filter((id) => !ordered.includes(id));
  const finalOrder = [...ordered, ...trailing];

  await deps.prisma.$transaction(
    finalOrder.map((id, index) =>
      deps.prisma.stackItem.update({ where: { id }, data: { position: index } }),
    ),
  );

  const { stack, items: reordered } = await loadOwnedStack(deps.prisma, userId, stackId);
  return toDetail(stack, reordered);
}

export interface SubscribeStackResult {
  /** How many of the stack's newsletters the user is now subscribed to. */
  subscribed: number;
  /** Total newsletters in the stack. */
  total: number;
}

/**
 * Subscribe a user to a set of stack items. Each item is best-effort and
 * idempotent; one bad item never sinks the batch. Shared by the owner
 * ("Subscribe to all" on your own stack) and public (subscribe to a stack
 * someone shared with you) paths.
 *
 * Goes through `subscribeUserToSource` like every other surface. It used to
 * branch between a bare `subscribeToSender` upsert and `materializeSubscription`
 * — neither of which provisions, so a stack subscribe produced rows with no
 * `provisionState`, no `deliverySource`, no ingest alias and no publisher
 * signup, and never told the search service. That was the sixth subscribe path,
 * and it was already open when the other five were unified.
 */
async function subscribeUserToStackItems(
  deps: SubscribeStackDeps,
  userId: string,
  items: StackItem[],
): Promise<SubscribeStackResult> {
  let subscribed = 0;
  // Without a signer we cannot store seeded issue bodies, and without config we
  // cannot reach the signup bridge — so there is nothing honest to do per item.
  if (!deps.signer || !deps.config) return { subscribed, total: items.length };
  const managerDeps = {
    prisma: deps.prisma,
    config: deps.config,
    signer: deps.signer,
    ...(deps.seedFetch ? { seedFetch: deps.seedFetch } : {}),
    ...(deps.seedDnsLookup ? { seedDnsLookup: deps.seedDnsLookup } : {}),
    ...(deps.proxyBase !== undefined ? { proxyBase: deps.proxyBase } : {}),
  };
  for (const item of items) {
    try {
      // `senderId` when the item has one: the stack points at a specific sender,
      // and a domain-only subscribe would re-derive the synthetic discovery
      // sender instead — a different row, with none of the editions already
      // ingested under the real one.
      await subscribeUserToSource(managerDeps, userId, {
        ...(item.senderId ? { senderId: item.senderId } : {}),
        domain: item.domain,
        name: item.name,
        ...(item.signupUrl ? { signupUrl: item.signupUrl } : {}),
        ...(item.category ? { category: item.category } : {}),
        ...(item.platform ? { platform: item.platform } : {}),
      });
      subscribed++;
    } catch {
      // Best-effort: skip this newsletter, keep going.
    }
  }
  return { subscribed, total: items.length };
}

/** Subscribe the user to every newsletter in one of their own stacks. */
export async function subscribeToStack(
  deps: SubscribeStackDeps,
  userId: string,
  stackId: string,
): Promise<SubscribeStackResult> {
  const { items } = await loadOwnedStack(deps.prisma, userId, stackId);
  return subscribeUserToStackItems(deps, userId, items);
}

// ── Public (shareable) stacks ────────────────────────────────────────────────

export interface PublicStackItem {
  kind: 'NEWSLETTER' | 'EDITION';
  domain: string;
  name: string;
  description: string | null;
  signupUrl: string | null;
  category: string | null;
  /** The edition's subject, for EDITION rows. */
  title: string | null;
  /**
   * The publisher's canonical URL for the edition, when it has one.
   *
   * Deliberately the *publisher's* URL and never a link into our stored copy.
   * A shared stack is read by people with no subscription to the sender, and
   * reading an edition here is authorized by that subscription — so the only
   * thing a stranger may be handed is the address the publisher already
   * publishes. `issueId` is not in this type at all.
   */
  url: string | null;
  note: string | null;
}

/** Public identity of whoever curated a stack (Phase 3 attribution). */
export interface StackCurator {
  username: string | null;
  displayName: string | null;
  avatarUrl: string | null;
}

export interface PublicStack {
  title: string;
  description: string | null;
  coverEmoji: string | null;
  itemCount: number;
  viewCount: number;
  curator: StackCurator;
  items: PublicStackItem[];
}

const CURATOR_SELECT = { username: true, displayName: true, avatarUrl: true } as const;

export interface StackMetadata {
  title: string;
  itemCount: number;
}

/** A stack is publicly reachable by token only when shared (UNLISTED/PUBLIC).
 *  A PRIVATE (or unknown) token is a 404 — never reveal a private stack. */
async function loadSharedStack(prisma: PrismaClient, token: string): Promise<Stack> {
  const stack = await prisma.stack.findUnique({ where: { token } });
  if (!stack || stack.visibility === 'PRIVATE') throw new StackNotFoundError();
  return stack;
}

/** Fetch a shared stack by token and count the view. */
export async function getPublicStack(deps: StacksDeps, token: string): Promise<PublicStack> {
  const stack = await loadSharedStack(deps.prisma, token);
  await deps.prisma.stack.update({
    where: { id: stack.id },
    data: { viewCount: { increment: 1 } },
  });
  const [owner, items] = await Promise.all([
    deps.prisma.user.findUnique({ where: { id: stack.ownerId }, select: CURATOR_SELECT }),
    deps.prisma.stackItem.findMany({
      where: { stackId: stack.id },
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
    }),
  ]);
  return {
    title: stack.title,
    description: stack.description,
    coverEmoji: stack.coverEmoji,
    itemCount: stack.itemCount,
    viewCount: stack.viewCount + 1,
    curator: {
      username: owner?.username ?? null,
      displayName: owner?.displayName ?? null,
      avatarUrl: owner?.avatarUrl ?? null,
    },
    items: items.map((i) => ({
      kind: i.kind,
      domain: i.domain,
      name: i.name,
      description: i.description,
      signupUrl: i.signupUrl,
      category: i.category,
      title: i.title,
      url: i.url,
      note: i.note,
    })),
  };
}

/** Title + count for the OG unfurl. Does not count a view. */
export async function fetchStackMetadata(deps: StacksDeps, token: string): Promise<StackMetadata> {
  const stack = await loadSharedStack(deps.prisma, token);
  return { title: stack.title, itemCount: stack.itemCount };
}

/** Subscribe the current user to every newsletter in a shared stack (by token,
 *  not ownership) — the public "Subscribe to all" CTA. */
export async function subscribeToPublicStack(
  deps: SubscribeStackDeps,
  userId: string,
  token: string,
): Promise<SubscribeStackResult> {
  const stack = await loadSharedStack(deps.prisma, token);
  const items = await deps.prisma.stackItem.findMany({
    where: { stackId: stack.id },
    orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
  });
  return subscribeUserToStackItems(deps, userId, items);
}

// ── Community: save/follow + Explore ─────────────────────────────────────────

/** A stack as it appears in the Explore grid or "Saved" shelf: the shareable
 *  summary plus its curator, social counts, and whether the viewer saved it. */
export interface CommunityStack {
  id: string;
  token: string;
  title: string;
  description: string | null;
  coverEmoji: string | null;
  itemCount: number;
  saveCount: number;
  viewCount: number;
  previewDomains: string[];
  curator: StackCurator;
  saved: boolean;
}

const COMMUNITY_INCLUDE = {
  owner: { select: { username: true, displayName: true, avatarUrl: true } },
  items: {
    orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
    take: CARD_PREVIEW,
    select: { domain: true },
  },
} satisfies Prisma.StackInclude;

type StackWithCommunity = Prisma.StackGetPayload<{ include: typeof COMMUNITY_INCLUDE }>;

function toCommunityStack(stack: StackWithCommunity, saved: boolean): CommunityStack {
  return {
    id: stack.id,
    token: stack.token,
    title: stack.title,
    description: stack.description,
    coverEmoji: stack.coverEmoji,
    itemCount: stack.itemCount,
    saveCount: stack.saveCount,
    viewCount: stack.viewCount,
    previewDomains: stack.items.map((i) => i.domain),
    curator: {
      username: stack.owner?.username ?? null,
      displayName: stack.owner?.displayName ?? null,
      avatarUrl: stack.owner?.avatarUrl ?? null,
    },
    saved,
  };
}

/** Recompute a stack's `saveCount` from the actual saves (never drift). */
async function syncSaveCount(prisma: PrismaClient, stackId: string): Promise<number> {
  const saveCount = await prisma.stackSave.count({ where: { stackId } });
  await prisma.stack.update({ where: { id: stackId }, data: { saveCount } });
  return saveCount;
}

export interface SaveStackResult {
  saved: boolean;
  saveCount: number;
}

/** Save/follow a shared stack. Only non-private stacks can be saved (a private
 *  token is a 404). Idempotent. */
export async function saveStack(
  deps: StacksDeps,
  userId: string,
  stackId: string,
): Promise<SaveStackResult> {
  const stack = await deps.prisma.stack.findUnique({
    where: { id: stackId },
    select: { id: true, visibility: true },
  });
  if (!stack || stack.visibility === 'PRIVATE') throw new StackNotFoundError();
  await deps.prisma.stackSave.upsert({
    where: { userId_stackId: { userId, stackId } },
    update: {},
    create: { userId, stackId },
  });
  return { saved: true, saveCount: await syncSaveCount(deps.prisma, stackId) };
}

export async function unsaveStack(
  deps: StacksDeps,
  userId: string,
  stackId: string,
): Promise<SaveStackResult> {
  await deps.prisma.stackSave.deleteMany({ where: { userId, stackId } });
  return { saved: false, saveCount: await syncSaveCount(deps.prisma, stackId) };
}

/** Stacks the user saved, newest-save first (their "Saved" shelf). Drops any
 *  that have since gone private. */
export async function listSavedStacks(deps: StacksDeps, userId: string): Promise<CommunityStack[]> {
  const saves = await deps.prisma.stackSave.findMany({
    where: { userId, stack: { visibility: { not: 'PRIVATE' } } },
    orderBy: { createdAt: 'desc' },
    include: { stack: { include: COMMUNITY_INCLUDE } },
  });
  return saves.map((s) => toCommunityStack(s.stack, true));
}

export interface ExploreStacksOptions {
  category?: string | undefined;
  limit?: number | undefined;
}

/** Public stacks for the community Explore grid — ranked by saves, then views,
 *  then recency. Excludes the viewer's own stacks and empty ones. */
export async function exploreStacks(
  deps: StacksDeps,
  userId: string,
  options: ExploreStacksOptions = {},
): Promise<CommunityStack[]> {
  const take = Math.min(Math.max(options.limit ?? 24, 1), 60);
  const stacks = await deps.prisma.stack.findMany({
    where: {
      visibility: 'PUBLIC',
      ownerId: { not: userId },
      itemCount: { gt: 0 },
      ...(options.category ? { items: { some: { category: options.category } } } : {}),
    },
    orderBy: [{ saveCount: 'desc' }, { viewCount: 'desc' }, { updatedAt: 'desc' }],
    take,
    include: COMMUNITY_INCLUDE,
  });
  const savedIds = new Set(
    (
      await deps.prisma.stackSave.findMany({
        where: { userId, stackId: { in: stacks.map((s) => s.id) } },
        select: { stackId: true },
      })
    ).map((x) => x.stackId),
  );
  return stacks.map((s) => toCommunityStack(s, savedIds.has(s.id)));
}
