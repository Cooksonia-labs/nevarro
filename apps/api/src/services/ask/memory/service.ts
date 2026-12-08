/**
 * Distilling durable facts about a reader from their own Ask turns.
 *
 * Runs as fire-and-forget background work *after* the answer has been streamed
 * and `done` sent, so it never delays a reply. Four gates stand in front of the
 * model call, all of them cheap and all checked before any spend.
 *
 * The cost shape matters: this is an extra generation per qualifying turn, so
 * "qualifying" has to be rare. With the gates below a pathological user reaches
 * ~48 calls a day and a realistic one 2-4 — materially fewer than the answers
 * they already ask for. It uses the small high-volume model rather than the Ask
 * model, for the same reason `insights` does: short structured output at volume.
 */
import { AskMemoryKind, type PrismaClient } from '@prisma/client';
import type { Config } from '../../../config.js';
import { createAIService } from '../../ai/ai-service.js';
import type { AILogger } from '../../ai/telemetry.js';
import type { AskTurn } from '../service.js';
import { parseMemories, type ParsedMemory } from './parse.js';
import { buildMemorySystemPrompt, buildMemoryTranscript, MEMORY_MAX_TOKENS } from './prompt.js';

/**
 * Which user-turns of a conversation trigger an extraction attempt.
 *
 * Front-loaded because the first few turns are where people say who they are
 * and how they want to be answered. Computed from history that is already
 * loaded, so the gate itself costs no query.
 */
const DISTILL_ON_TURNS = new Set([2, 5, 10, 20]);

/** Minimum gap between attempts for one reader, across all conversations. */
export const DISTILL_COOLDOWN_MS = 30 * 60 * 1000;

/** Most memories one reader may accumulate. */
export const MAX_MEMORIES_PER_USER = 40;

/** A memory that has never been restated goes stale after this. */
const MEMORY_MAX_AGE_MS = 180 * 24 * 60 * 60 * 1000;

/** How many memories are fed back into a prompt. */
export const MEMORY_PROMPT_LIMIT = 12;

export interface DistillDeps {
  prisma: PrismaClient;
  config: Config;
  logger?: AILogger;
  /** Injectable transport, matching `AskServiceDeps`. Tests pin the model reply. */
  fetchImpl?: typeof fetch;
  /** Invalidates the reader's cached profile so a new fact lands next turn. */
  onMemoriesChanged?: (userId: string) => void;
}

export interface DistillInput {
  userId: string;
  conversationId: string;
  /** Prior turns, oldest first, excluding the current question. */
  history: AskTurn[];
  /** The question just answered. */
  question: string;
  now?: Date;
}

/** Turn number of the question just answered, counting only the reader's turns. */
export function userTurnNumber(history: AskTurn[]): number {
  return history.filter((t) => t.role === 'user').length + 1;
}

/** Is this a turn we would even consider distilling? Pure — no I/O. */
export function isDistillTurn(history: AskTurn[]): boolean {
  return DISTILL_ON_TURNS.has(userTurnNumber(history));
}

/**
 * Extract and persist. Best-effort: every failure path is swallowed and logged.
 *
 * Returns what it wrote so tests can assert on it; callers ignore it.
 */
export async function distillMemories(
  deps: DistillDeps,
  input: DistillInput,
): Promise<ParsedMemory[]> {
  const { prisma, config } = deps;
  const now = input.now ?? new Date();

  // Gate: per-user cooldown. Read and written even when nothing is learned —
  // see the schema comment on `askMemoryDistilledAt` for why this is a column
  // rather than max(AskMemory.updatedAt).
  const user = await prisma.user.findUnique({
    where: { id: input.userId },
    select: { askMemoryDistilledAt: true },
  });
  const last = user?.askMemoryDistilledAt;
  if (last && now.getTime() - last.getTime() < DISTILL_COOLDOWN_MS) return [];

  // Stamped before the call, not after: an attempt that throws must still push
  // the cooldown out, or a persistently failing extractor retries every turn.
  await prisma.user.update({
    where: { id: input.userId },
    data: { askMemoryDistilledAt: now },
  });

  const serviceDeps: Parameters<typeof createAIService>[0] = { config };
  if (deps.logger) serviceDeps.logger = deps.logger;
  if (deps.fetchImpl) serviceDeps.fetchImpl = deps.fetchImpl;

  const response = await createAIService(serviceDeps).generate({
    feature: 'ask-memory',
    model: config.ANTHROPIC_MODEL,
    maxOutputTokens: MEMORY_MAX_TOKENS,
    system: buildMemorySystemPrompt(),
    messages: [{ role: 'user', content: buildMemoryTranscript(input.history, input.question) }],
  });

  const { memories, droppedForPii } = parseMemories(response.text);
  if (droppedForPii.length > 0) {
    // Keys only. Logging the value would put the PII in the logs instead of the
    // database, which is not an improvement.
    deps.logger?.warn(
      { userId: input.userId, keys: droppedForPii },
      'ask memory dropped entries that looked like personal data',
    );
  }
  if (memories.length === 0) return [];

  await persistMemories(prisma, input.userId, input.conversationId, memories, now);
  deps.onMemoriesChanged?.(input.userId);
  return memories;
}

/**
 * Upsert on `(userId, key)` so a restatement re-confirms rather than
 * duplicating, then prune. Pruning happens on the write path only — no sweep
 * worker, and it only needs to run when we are already writing.
 */
async function persistMemories(
  prisma: PrismaClient,
  userId: string,
  conversationId: string,
  memories: ParsedMemory[],
  now: Date,
): Promise<void> {
  for (const m of memories) {
    await prisma.askMemory.upsert({
      where: { userId_key: { userId, key: m.key } },
      create: {
        userId,
        kind: m.kind,
        key: m.key,
        value: m.value,
        sourceConversationId: conversationId,
      },
      update: {
        kind: m.kind,
        value: m.value,
        sourceConversationId: conversationId,
        confirmCount: { increment: 1 },
      },
    });
  }
  await pruneMemories(prisma, userId, now);
}

/** Drop stale one-off facts, then trim to the cap, weakest first. */
export async function pruneMemories(
  prisma: PrismaClient,
  userId: string,
  now: Date,
): Promise<void> {
  // A fact stated once and never repeated, half a year ago, is not a fact about
  // this reader any more. One that keeps coming up survives regardless of age.
  await prisma.askMemory.deleteMany({
    where: {
      userId,
      confirmCount: 1,
      updatedAt: { lt: new Date(now.getTime() - MEMORY_MAX_AGE_MS) },
    },
  });

  const count = await prisma.askMemory.count({ where: { userId } });
  if (count <= MAX_MEMORIES_PER_USER) return;

  const excess = await prisma.askMemory.findMany({
    where: { userId },
    orderBy: [{ confirmCount: 'asc' }, { updatedAt: 'asc' }],
    take: count - MAX_MEMORIES_PER_USER,
    select: { id: true },
  });
  await prisma.askMemory.deleteMany({ where: { id: { in: excess.map((m) => m.id) } } });
}

/**
 * The reader's memories as prompt lines, newest first. Never throws — a memory
 * is an enhancement, and losing one must not cost the reader their answer.
 */
export async function loadMemoryLines(
  prisma: PrismaClient,
  userId: string,
  onError?: (err: unknown) => void,
): Promise<string[]> {
  try {
    const rows = await prisma.askMemory.findMany({
      where: { userId },
      orderBy: { updatedAt: 'desc' },
      take: MEMORY_PROMPT_LIMIT,
      select: { value: true },
    });
    return rows.map((r) => r.value);
  } catch (err) {
    onError?.(err);
    return [];
  }
}

export { AskMemoryKind };
