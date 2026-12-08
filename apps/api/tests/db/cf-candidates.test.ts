import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import {
  cfCandidatesForUser,
  persistMatrix,
} from '../../src/services/recommendations/cf-engine.js';
import { setupTestDb, teardownTestDb } from '../helpers/test-db.js';

/**
 * `cfCandidatesForUser` had no test at all, which is how a full-table
 * `GROUP BY sender_id` over every ACTIVE subscription survived on the
 * per-request path.
 *
 * The count now comes from a correlated subquery scoped to the candidate
 * senders. These pin the property that made that safe to do: the novelty bonus
 * is `1 / ln(2 + activeSubscriberCount)` and a sender with **no** active
 * subscriptions must score `1 / ln(2)` — the old code reached that via
 * `map.get(id) ?? 0`, the new one via `COUNT(*)` over an empty set. If those
 * ever diverge, ranking silently changes for exactly the newest senders the
 * bonus exists to promote.
 */
describe('cfCandidatesForUser novelty damping', () => {
  let db: PrismaClient;
  let meId = '';

  // The column is `vector(512)`, so a vector must be exactly that wide
  // regardless of how many senders this fixture actually uses.
  const vec = (fill: number): Float32Array => {
    const v = new Float32Array(512);
    v.fill(fill);
    return v;
  };

  beforeAll(async () => {
    db = await setupTestDb();

    const mkUser = async (email: string) =>
      (
        await db.user.create({
          data: { email, passwordHash: 'scrypt$d$d$d' },
          select: { id: true },
        })
      ).id;
    const mkSender = async (fromEmail: string, name: string) =>
      (
        await db.newsletterSender.create({
          data: { fromEmail, fromName: name, domain: 'example.com' },
          select: { id: true },
        })
      ).id;

    meId = await mkUser('cf-me@example.com');
    const neighbourId = await mkUser('cf-neighbour@example.com');

    // `popular` gets active subscribers; `fresh` deliberately gets none, which
    // is the zero-count case the two implementations reach differently.
    const popular = await mkSender('popular@example.com', 'Popular');
    const fresh = await mkSender('fresh@example.com', 'Fresh');

    for (let i = 0; i < 5; i += 1) {
      const subscriberId = await mkUser(`cf-sub${i}@example.com`);
      await db.subscription.create({
        data: { userId: subscriberId, senderId: popular, status: 'ACTIVE' },
      });
    }
    // An UNSUBSCRIBED row must not count toward the damping.
    const lapsedId = await mkUser('cf-lapsed@example.com');
    await db.subscription.create({
      data: { userId: lapsedId, senderId: popular, status: 'UNSUBSCRIBED' },
    });

    // The neighbour read one edition from each sender, so both are candidates.
    for (const senderId of [popular, fresh]) {
      const issue = await db.newsletterIssue.create({
        data: {
          senderId,
          subject: `edition from ${senderId}`,
          receivedAt: new Date(),
          htmlStorageKey: `k/${senderId}`,
        },
        select: { id: true },
      });
      await db.userIssueEvent.create({
        data: { userId: neighbourId, issueId: issue.id, eventType: 'READ', occurredAt: new Date() },
      });
    }

    // A matrix with me and one near-identical neighbour.
    await persistMatrix(
      { prisma: db },
      {
        dimension: 2,
        senderIdsByIdx: [popular, fresh],
        vectors: new Map([
          [meId, vec(1)],
          [neighbourId, vec(1)],
        ]),
      },
    );
  });

  afterAll(async () => {
    await teardownTestDb();
  });

  it('damps by ACTIVE subscriber count, ignoring unsubscribed rows', async () => {
    const candidates = await cfCandidatesForUser({ prisma: db }, meId);
    const byName = new Map(candidates.map((c) => [c.senderId, c]));
    expect(candidates.length).toBe(2);

    const popular = [...byName.values()].find((c) => c.noveltyBonus !== 1 / Math.log(2));
    // 5 ACTIVE + 1 UNSUBSCRIBED must read as 5, not 6.
    expect(popular?.noveltyBonus).toBeCloseTo(1 / Math.log(2 + 5), 12);
  });

  it('scores a sender with no active subscriptions as 1/ln(2)', async () => {
    const candidates = await cfCandidatesForUser({ prisma: db }, meId);
    // COUNT(*) over an empty set is 0 — the exact value the old
    // `subsBySender.get(id) ?? 0` produced. This is the equality that lets the
    // global aggregate be deleted without changing any ranking.
    const fresh = candidates.find((c) => c.noveltyBonus === 1 / Math.log(2));
    expect(fresh).toBeDefined();
    expect(fresh?.noveltyBonus).toBe(1 / Math.log(2 + 0));
  });

  it('ranks the newer sender above the popular one at equal read rate', async () => {
    const candidates = await cfCandidatesForUser({ prisma: db }, meId);
    // Both were read by the same single neighbour, so similarUserReadRate ties
    // and the novelty bonus is the only thing ordering them. That is the whole
    // point of the term.
    expect(candidates[0]!.noveltyBonus).toBeGreaterThan(candidates[1]!.noveltyBonus);
    expect(candidates[0]!.score).toBeGreaterThan(candidates[1]!.score);
  });
});
