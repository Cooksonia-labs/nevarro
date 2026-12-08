import { describe, expect, it } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import {
  embedUsers,
  streamUserVectors,
  type InteractionRow,
} from '../../src/services/recommendations/cf-engine.js';

interface SqlRow {
  user_id: string;
  sender_id: string;
  weight: number;
}

/**
 * A Prisma stand-in that serves the aggregate one page at a time.
 *
 * It hands out rows sequentially rather than re-deriving them from the cursor
 * in the SQL, which is exactly what a correct keyset walk over a stable
 * ordering produces — so the generator's own bookkeeping (where a user ends,
 * when a batch is full, what carries across a page boundary) is what's under
 * test here. That the *SQL* cursor is applied at all is asserted separately
 * below; that it paginates correctly against Postgres is left to the
 * integration run, since no fake can prove that.
 */
function fakePrisma(rows: SqlRow[]): { prisma: PrismaClient; queries: string[] } {
  let served = 0;
  const queries: string[] = [];
  const prisma = {
    $queryRaw: (sql: { sql: string }) => {
      queries.push(sql.sql);
      // The limit is the last parameter of the page query.
      const limit = Number((sql as unknown as { values: unknown[] }).values.at(-1));
      const page = rows.slice(served, served + limit);
      served += page.length;
      return Promise.resolve(page);
    },
  } as unknown as PrismaClient;
  return { prisma, queries };
}

async function collect(
  gen: AsyncGenerator<Map<string, Float32Array>>,
): Promise<{ merged: Map<string, Float32Array>; batchSizes: number[] }> {
  const merged = new Map<string, Float32Array>();
  const batchSizes: number[] = [];
  for await (const batch of gen) {
    batchSizes.push(batch.size);
    for (const [k, v] of batch) {
      // A user appearing in two batches would mean a half-embedded vector got
      // flushed early — the bug this whole shape exists to avoid.
      expect(merged.has(k)).toBe(false);
      merged.set(k, v);
    }
  }
  return { merged, batchSizes };
}

const asRows = (rows: SqlRow[]): InteractionRow[] =>
  rows.map((r) => ({ userId: r.user_id, senderId: r.sender_id, weight: r.weight }));

describe('streamUserVectors', () => {
  const basis = ['sA', 'sB', 'sC'];

  it('produces exactly what embedUsers produces over the same rows', async () => {
    const rows: SqlRow[] = [
      { user_id: 'u1', sender_id: 'sA', weight: 5 },
      { user_id: 'u1', sender_id: 'sC', weight: 1 },
      { user_id: 'u2', sender_id: 'sB', weight: 3 },
      { user_id: 'u3', sender_id: 'sA', weight: 8 },
      { user_id: 'u3', sender_id: 'sB', weight: 2 },
      { user_id: 'u3', sender_id: 'sC', weight: 4 },
    ];
    const { prisma } = fakePrisma(rows);

    const { merged } = await collect(streamUserVectors({ prisma }, basis, { pageSize: 100 }));
    const expected = embedUsers(asRows(rows), basis);

    expect([...merged.keys()].sort()).toEqual([...expected.keys()].sort());
    for (const [userId, vec] of expected) {
      expect(Array.from(merged.get(userId)!)).toEqual(Array.from(vec));
    }
  });

  it('keeps a user whole when their rows straddle a page boundary', async () => {
    // u2's three rows land either side of the pageSize=4 cut.
    const rows: SqlRow[] = [
      { user_id: 'u1', sender_id: 'sA', weight: 1 },
      { user_id: 'u1', sender_id: 'sB', weight: 2 },
      { user_id: 'u2', sender_id: 'sA', weight: 3 },
      { user_id: 'u2', sender_id: 'sB', weight: 4 },
      { user_id: 'u2', sender_id: 'sC', weight: 5 },
      { user_id: 'u3', sender_id: 'sC', weight: 6 },
    ];
    const { prisma, queries } = fakePrisma(rows);

    const { merged } = await collect(streamUserVectors({ prisma }, basis, { pageSize: 4 }));

    expect(queries.length).toBeGreaterThan(1);
    // All three of u2's weights present — not just the two from the first page.
    expect(Array.from(merged.get('u2')!)).toEqual([3, 4, 5]);
    expect(Array.from(merged.get('u1')!)).toEqual([1, 2, 0]);
    expect(Array.from(merged.get('u3')!)).toEqual([0, 0, 6]);
  });

  it('keeps a user whole when their rows span more than a whole page', async () => {
    // The regression a user-keyed cursor causes: u2 has more rows than a page
    // holds, so advancing past "the last user seen" would drop them entirely.
    const wide = ['s0', 's1', 's2', 's3', 's4', 's5'];
    const rows: SqlRow[] = [
      { user_id: 'u1', sender_id: 's0', weight: 1 },
      ...wide.map((s, i) => ({ user_id: 'u2', sender_id: s, weight: i + 1 })),
      { user_id: 'u3', sender_id: 's5', weight: 9 },
    ];
    const { prisma } = fakePrisma(rows);

    const { merged } = await collect(streamUserVectors({ prisma }, wide, { pageSize: 2 }));

    expect(merged.has('u2')).toBe(true);
    expect(Array.from(merged.get('u2')!)).toEqual([1, 2, 3, 4, 5, 6]);
    expect([...merged.keys()].sort()).toEqual(['u1', 'u2', 'u3']);
  });

  it('applies a keyset cursor on every page after the first', async () => {
    const rows: SqlRow[] = [
      { user_id: 'u1', sender_id: 'sA', weight: 1 },
      { user_id: 'u2', sender_id: 'sB', weight: 2 },
      { user_id: 'u3', sender_id: 'sC', weight: 3 },
    ];
    const { prisma, queries } = fakePrisma(rows);

    await collect(streamUserVectors({ prisma }, basis, { pageSize: 1 }));

    expect(queries[0]).not.toContain('(e.user_id, i.sender_id) >');
    expect(queries.slice(1).every((q) => q.includes('(e.user_id, i.sender_id) >'))).toBe(true);
  });

  it('caps batch size, so peak memory tracks the batch and not the user count', async () => {
    const rows: SqlRow[] = Array.from({ length: 10 }, (_, i) => ({
      user_id: `u${i}`,
      sender_id: 'sA',
      weight: 1,
    }));
    const { prisma } = fakePrisma(rows);

    const { merged, batchSizes } = await collect(
      streamUserVectors({ prisma }, basis, { pageSize: 100, batchSize: 3 }),
    );

    expect(merged.size).toBe(10);
    expect(Math.max(...batchSizes)).toBeLessThanOrEqual(3);
    expect(batchSizes.length).toBeGreaterThan(1);
  });

  it('omits users whose senders are all outside the basis', async () => {
    const rows: SqlRow[] = [
      { user_id: 'u1', sender_id: 'not-in-basis', weight: 5 },
      { user_id: 'u2', sender_id: 'sA', weight: 2 },
    ];
    const { prisma } = fakePrisma(rows);

    const { merged } = await collect(streamUserVectors({ prisma }, basis, { pageSize: 100 }));

    expect(merged.has('u1')).toBe(false);
    expect(Array.from(merged.get('u2')!)).toEqual([2, 0, 0]);
  });

  it('yields nothing at all when there are no interactions', async () => {
    const { prisma } = fakePrisma([]);
    const { merged, batchSizes } = await collect(streamUserVectors({ prisma }, basis));
    expect(merged.size).toBe(0);
    expect(batchSizes).toEqual([]);
  });
});
