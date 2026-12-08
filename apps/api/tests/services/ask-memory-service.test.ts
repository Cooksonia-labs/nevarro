import { describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import type { Config } from '../../src/config.js';
import {
  DISTILL_COOLDOWN_MS,
  distillMemories,
  isDistillTurn,
  loadMemoryLines,
  userTurnNumber,
} from '../../src/services/ask/memory/service.js';
import type { AskTurn } from '../../src/services/ask/service.js';

const asPrisma = (p: unknown) => p as unknown as PrismaClient;

/**
 * `AI_PROVIDER: 'fake'` runs the in-process deterministic provider — no
 * network, no credential. It returns two memories shaped to pass the real
 * `parseMemories`, which is what makes the persistence assertions below real.
 * Tests that need a *different* reply stub the transport via `fetchImpl`.
 */
const config = {
  AI_PROVIDER: 'fake',
  AI_ENABLED: true,
  ANTHROPIC_MODEL: 'claude-haiku-4-5-20251001',
} as unknown as Config;

/** History containing `n` reader turns, so the next one is turn n+1. */
function historyWith(userTurns: number): AskTurn[] {
  return Array.from({ length: userTurns }, (_, i) => [
    { role: 'user' as const, content: `q${i}` },
    { role: 'assistant' as const, content: `a${i}` },
  ]).flat();
}

describe('userTurnNumber / isDistillTurn', () => {
  it('counts only the reader’s turns, including the one being answered', () => {
    expect(userTurnNumber([])).toBe(1);
    expect(userTurnNumber(historyWith(1))).toBe(2);
    expect(userTurnNumber(historyWith(4))).toBe(5);
  });

  /**
   * Front-loaded on purpose: the first few turns are where people say who they
   * are. The gate is what bounds cost — without it this is an extra model call
   * on every single turn.
   */
  it('fires on turns 2, 5, 10 and 20 only', () => {
    const fires = [1, 2, 3, 4, 5, 6, 9, 10, 11, 19, 20, 21].filter((n) =>
      isDistillTurn(historyWith(n - 1)),
    );
    expect(fires).toEqual([2, 5, 10, 20]);
  });

  it('never fires on the first turn, where nothing has been said yet', () => {
    expect(isDistillTurn([])).toBe(false);
  });
});

describe('distillMemories', () => {
  function prismaFor(distilledAt: Date | null) {
    const upsert = vi.fn().mockResolvedValue({});
    return {
      upsert,
      update: vi.fn().mockResolvedValue({}),
      prisma: asPrisma({
        user: {
          findUnique: vi.fn().mockResolvedValue({ askMemoryDistilledAt: distilledAt }),
          update: vi.fn().mockResolvedValue({}),
        },
        askMemory: {
          upsert,
          count: vi.fn().mockResolvedValue(1),
          deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
          findMany: vi.fn().mockResolvedValue([]),
        },
      }),
    };
  }

  const input = {
    userId: 'u1',
    conversationId: 'c1',
    history: historyWith(1),
    question: 'I trade credit',
    now: new Date('2026-09-05T12:00:00Z'),
  };

  it('does nothing inside the cooldown, and never calls the model', async () => {
    const recent = new Date(input.now.getTime() - DISTILL_COOLDOWN_MS + 1_000);
    const { prisma } = prismaFor(recent);
    expect(await distillMemories({ prisma, config }, input)).toEqual([]);
    expect(vi.mocked(prisma.user.update)).not.toHaveBeenCalled();
  });

  it('proceeds once the cooldown has elapsed', async () => {
    const old = new Date(input.now.getTime() - DISTILL_COOLDOWN_MS - 1_000);
    const { prisma } = prismaFor(old);
    await distillMemories({ prisma, config }, input);
    expect(vi.mocked(prisma.user.update)).toHaveBeenCalledTimes(1);
  });

  /**
   * Stamped before the model call, not after. A persistently failing extractor
   * would otherwise never advance the cooldown and would retry on every
   * qualifying turn forever.
   */
  it('advances the cooldown even when the model call throws', async () => {
    const { prisma } = prismaFor(null);
    const failing = { ...config, AI_PROVIDER: 'anthropic' } as unknown as Config;
    await expect(distillMemories({ prisma, config: failing }, input)).rejects.toThrow();
    expect(vi.mocked(prisma.user.update)).toHaveBeenCalledTimes(1);
  });

  it('persists what it learned and invalidates the cached profile', async () => {
    const { prisma, upsert } = prismaFor(null);
    const onMemoriesChanged = vi.fn();
    // The fake provider returns two memories shaped to pass the real parser.
    const learned = await distillMemories({ prisma, config, onMemoriesChanged }, input);
    expect(learned).toHaveLength(2);
    expect(upsert).toHaveBeenCalledTimes(2);
    // Upserted on (userId, key), so a restatement re-confirms rather than
    // growing a second near-duplicate row.
    expect(upsert.mock.calls[0]?.[0]?.where).toEqual({
      userId_key: { userId: 'u1', key: 'fake-provider' },
    });
    expect(upsert.mock.calls[0]?.[0]?.update?.confirmCount).toEqual({ increment: 1 });
    expect(onMemoriesChanged).toHaveBeenCalledWith('u1');
  });

  describe('when the model finds nothing durable', () => {
    /** Most conversations contain nothing worth keeping; that path must be silent. */
    const emptyReply = { memories: [] };
    const stubFetch = (payload: unknown) =>
      vi.fn(async () =>
        Response.json({ content: [{ type: 'text', text: JSON.stringify(payload) }] }),
      ) as unknown as typeof fetch;
    const anthropic = { ...config, AI_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'sk-t' } as Config;

    it('writes nothing', async () => {
      const { prisma, upsert } = prismaFor(null);
      const learned = await distillMemories(
        { prisma, config: anthropic, fetchImpl: stubFetch(emptyReply) },
        input,
      );
      expect(learned).toEqual([]);
      expect(upsert).not.toHaveBeenCalled();
    });

    it('does not invalidate the cached profile', async () => {
      const { prisma } = prismaFor(null);
      const onMemoriesChanged = vi.fn();
      await distillMemories(
        { prisma, config: anthropic, fetchImpl: stubFetch(emptyReply), onMemoriesChanged },
        input,
      );
      expect(onMemoriesChanged).not.toHaveBeenCalled();
    });

    // The cooldown still advances, or a reader who never says anything durable
    // is re-distilled on every qualifying turn forever.
    it('still advances the cooldown', async () => {
      const { prisma } = prismaFor(null);
      await distillMemories({ prisma, config: anthropic, fetchImpl: stubFetch(emptyReply) }, input);
      expect(vi.mocked(prisma.user.update)).toHaveBeenCalledTimes(1);
    });
  });
});

describe('loadMemoryLines', () => {
  it('returns the values newest first, capped', async () => {
    const findMany = vi.fn().mockResolvedValue([{ value: 'Trades credit.' }]);
    const prisma = asPrisma({ askMemory: { findMany } });
    expect(await loadMemoryLines(prisma, 'u1')).toEqual(['Trades credit.']);
    const args = findMany.mock.calls[0]?.[0];
    expect(args.orderBy).toEqual({ updatedAt: 'desc' });
    expect(args.take).toBeGreaterThan(0);
    expect(args.where).toEqual({ userId: 'u1' });
  });

  // A memory is an enhancement; losing one must not cost the reader an answer.
  it('degrades to no lines when the query fails', async () => {
    const prisma = asPrisma({
      askMemory: { findMany: vi.fn().mockRejectedValue(new Error('db down')) },
    });
    const onError = vi.fn();
    expect(await loadMemoryLines(prisma, 'u1', onError)).toEqual([]);
    expect(onError).toHaveBeenCalledTimes(1);
  });
});
