/**
 * Stack Review persistence — cache-or-generate, plus the rollup read.
 *
 * Every read is scoped by `ownerId` and a miss throws `StackNotFoundError`
 * (→ 404, not 403), matching `stacks-service.ts`: a non-owner must not be able
 * to learn that a stack exists, and a review is strictly owner-only because its
 * grounding includes the owner's own subscribed editions.
 *
 * `now` is injected so window bucketing stays deterministic under test.
 */
import { Prisma, type PrismaClient, type StackReview } from '@prisma/client';
import type { Config } from '../../config.js';
import type { BodyLoader } from '../typesense/index.js';
import type { EditionSearcher } from '../ask/retrieval.js';
import type { AILogger } from '../ai/telemetry.js';
import { StackNotFoundError } from '../stacks-service.js';
import { gatherCorpus } from './corpus.js';
import { buildRollup, type RollupInput } from './rollup.js';
import { generateReview } from './service.js';
import type {
  CorpusEdition,
  ReviewCitation,
  ReviewTopic,
  StackReviewDto,
  StacksRollupDto,
} from './types.js';
import { currentWindowStart, previousWindowStart } from './window.js';

export interface StackReviewDeps {
  prisma: PrismaClient;
  config: Config;
  bodyLoader?: BodyLoader;
  searchEditions?: EditionSearcher | null;
  fetchImpl?: typeof fetch;
  /** Where the AI service emits its per-call telemetry line. Optional. */
  logger?: AILogger;
  /** Injected clock. Defaults to real time at the call site, never at module load. */
  now?: () => Date;
}

function toDto(row: StackReview): StackReviewDto {
  return {
    stackId: row.stackId,
    windowStart: row.windowStart.toISOString(),
    topics: row.topics as unknown as ReviewTopic[],
    narrative: row.narrative,
    citations: row.citations as unknown as ReviewCitation[],
    editionCount: row.editionCount,
    generatedAt: row.generatedAt.toISOString(),
  };
}

/** An empty review — a stack with nothing to say this week, cached like any other. */
function emptyDto(stackId: string, windowStart: Date): StackReviewDto {
  return {
    stackId,
    windowStart: windowStart.toISOString(),
    topics: [],
    narrative: '',
    citations: [],
    editionCount: 0,
    generatedAt: new Date(0).toISOString(),
  };
}

async function loadOwnedStack(prisma: PrismaClient, userId: string, stackId: string) {
  const stack = await prisma.stack.findFirst({
    where: { id: stackId, ownerId: userId },
    include: {
      items: {
        orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
        select: { domain: true, name: true, senderId: true },
      },
    },
  });
  if (!stack) throw new StackNotFoundError();
  return stack;
}

/** Last window's topic labels, so the model can judge movement. */
async function previousTopicLabels(
  prisma: PrismaClient,
  stackId: string,
  windowStart: Date,
): Promise<string[]> {
  const prior = await prisma.stackReview.findUnique({
    where: { stackId_windowStart: { stackId, windowStart: previousWindowStart(windowStart) } },
  });
  if (!prior) return [];
  return (prior.topics as unknown as ReviewTopic[]).map((t) => t.label);
}

/**
 * Persist a generated review.
 *
 * Two tabs opening the Stacks space at once would both miss the cache and both
 * generate. The unique `(stackId, windowStart)` makes that safe: the loser's
 * insert hits P2002 and we return the winner's row instead of erroring. Slightly
 * wasteful in tokens for one request; never wrong.
 */
async function persistReview(
  prisma: PrismaClient,
  stackId: string,
  windowStart: Date,
  data: {
    topics: ReviewTopic[];
    narrative: string;
    citations: ReviewCitation[];
    editionCount: number;
  },
): Promise<StackReview> {
  try {
    return await prisma.stackReview.create({
      data: {
        stackId,
        windowStart,
        topics: data.topics as unknown as Prisma.InputJsonValue,
        narrative: data.narrative,
        citations: data.citations as unknown as Prisma.InputJsonValue,
        editionCount: data.editionCount,
      },
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      const winner = await prisma.stackReview.findUnique({
        where: { stackId_windowStart: { stackId, windowStart } },
      });
      if (winner) return winner;
    }
    throw err;
  }
}

/**
 * This window's review for one owned stack, generating and caching on first view.
 *
 * Returns an empty review (rather than throwing) when the stack has no editions
 * to review or the generation fails — those are ordinary states, and the UI has
 * a quiet empty treatment for them. A failed generation is deliberately *not*
 * cached, so the next view retries instead of showing nothing for a week.
 */
export async function getStackReview(
  deps: StackReviewDeps,
  userId: string,
  stackId: string,
): Promise<StackReviewDto> {
  const now = (deps.now ?? (() => new Date()))();
  const windowStart = currentWindowStart(now);

  const stack = await loadOwnedStack(deps.prisma, userId, stackId);

  const cached = await deps.prisma.stackReview.findUnique({
    where: { stackId_windowStart: { stackId, windowStart } },
  });
  if (cached) return toDto(cached);

  const editions = await gatherCorpus(deps, { userId, items: stack.items, windowStart });
  if (editions.length === 0) return emptyDto(stackId, windowStart);

  const previousTopics = await previousTopicLabels(deps.prisma, stackId, windowStart);
  const generated = await generateReview(deps, {
    stackTitle: stack.title,
    editions,
    previousTopics,
  });
  if (!generated) return emptyDto(stackId, windowStart);

  const citations = citationsFor(editions);
  const row = await persistReview(deps.prisma, stackId, windowStart, {
    topics: generated.topics,
    narrative: generated.narrative,
    citations,
    editionCount: editions.length,
  });
  return toDto(row);
}

/** Citations are the retrieved set itself — deterministic, not parsed from output. */
function citationsFor(editions: CorpusEdition[]): ReviewCitation[] {
  return editions.map((e) => e.citation);
}

/**
 * The cross-stack panel. Reads each owned stack's review for this window —
 * generating any that are missing — then merges them with no extra model call.
 *
 * Generation is sequential rather than `Promise.all`: a reader with eight stacks
 * would otherwise fire eight concurrent LLM calls on one page load. The first
 * visit of the week is slower; every later visit is pure cache.
 */
export async function getStacksRollup(
  deps: StackReviewDeps,
  userId: string,
): Promise<StacksRollupDto> {
  const stacks = await deps.prisma.stack.findMany({
    where: { ownerId: userId, itemCount: { gt: 0 } },
    orderBy: { updatedAt: 'desc' },
    select: { id: true, title: true },
  });

  const inputs: RollupInput[] = [];
  for (const stack of stacks) {
    const review = await getStackReview(deps, userId, stack.id);
    inputs.push({ stackId: stack.id, stackTitle: stack.title, review });
  }
  return buildRollup(inputs);
}
