import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import {
  disableAccount,
  getRotationStatus,
  mintInboundAddress,
  reenableAccount,
  rotateInboundAddress,
  RotationWindowOpenError,
} from '../../src/services/accounts/account-service.js';
import { resolveAccountFromRecipient } from '../../src/services/accounts/resolve-account.js';
import { setupTestDb, teardownTestDb } from '../helpers/test-db.js';

const DAY = 24 * 60 * 60 * 1000;
const DOMAIN = 'in.nevarroapp.com';

/**
 * `account-service.ts` had no test file at all.
 *
 * `resolve-account.test.ts` covers the grace window by hand-inserting
 * `retiredAt`/`graceUntil` rows, which proves the *resolver* reads them but says
 * nothing about whether `rotateInboundAddress` ever writes them. So the two
 * halves of rotation were each verified against an assumption about the other.
 * These tests call the real function and then route against what it wrote.
 */
describe('account-service', () => {
  let db: PrismaClient;

  beforeAll(async () => {
    db = await setupTestDb();
  });

  afterAll(async () => {
    await teardownTestDb();
  });

  // The reservation ledger deliberately survives user deletion, so a fixed
  // address in a later test would collide on the unique index with a row whose
  // owner is long gone. Clear both, in FK order.
  beforeEach(async () => {
    await db.accountAddress.deleteMany({});
    await db.account.deleteMany({});
    await db.user.deleteMany({});
  });

  async function makeUser(email: string, address: string): Promise<string> {
    const user = await db.user.create({
      data: {
        email,
        passwordHash: 'scrypt$dummy$dummy$dummy',
        account: {
          create: {
            publicId: `acc_${email.replace(/\W/g, '').padEnd(32, '0').slice(0, 32)}`,
            addresses: { create: { address, isPrimary: true } },
          },
        },
      },
      select: { id: true },
    });
    return user.id;
  }

  describe('mintInboundAddress', () => {
    it('mints on the requested domain in the documented shape', async () => {
      const minted = await mintInboundAddress(db, DOMAIN);
      expect(minted).toMatch(/^u-[A-Za-z0-9_-]{8}@in\.nevarroapp\.com$/);
    });

    // The reservation ledger is the whole reason the table is append-only: a
    // retired address still in a publisher's address book must never be handed
    // to someone else. Checking live accounts instead of the ledger would.
    it('never re-issues an address held by a tombstone row', async () => {
      const userId = await makeUser('tombstone@example.com', 'u-tomb0001@in.nevarroapp.com');
      await db.user.delete({ where: { id: userId } });

      const orphan = await db.accountAddress.findUnique({
        where: { address: 'u-tomb0001@in.nevarroapp.com' },
        select: { accountId: true },
      });
      expect(orphan).not.toBeNull();
      expect(orphan?.accountId).toBeNull(); // ON DELETE SET NULL left the reservation

      for (let i = 0; i < 20; i++) {
        expect(await mintInboundAddress(db, DOMAIN)).not.toBe('u-tomb0001@in.nevarroapp.com');
      }
    });
  });

  describe('rotateInboundAddress', () => {
    it('retires the old address into a grace window and makes the new one primary', async () => {
      const userId = await makeUser('rotate@example.com', 'u-rot00001@in.nevarroapp.com');
      const now = new Date('2026-08-14T12:00:00.000Z');

      const next = await rotateInboundAddress(db, userId, DOMAIN, { now, graceDays: 90 });

      expect(next).not.toBe('u-rot00001@in.nevarroapp.com');

      const rows = await db.accountAddress.findMany({
        where: { account: { userId } },
        orderBy: { createdAt: 'asc' },
      });
      expect(rows).toHaveLength(2);

      const old = rows.find((r) => r.address === 'u-rot00001@in.nevarroapp.com');
      expect(old?.isPrimary).toBe(false);
      expect(old?.retiredAt?.toISOString()).toBe(now.toISOString());
      expect(old?.graceUntil?.getTime()).toBe(now.getTime() + 90 * DAY);

      const fresh = rows.find((r) => r.address === next);
      expect(fresh?.isPrimary).toBe(true);
      expect(fresh?.retiredAt).toBeNull();

      const account = await db.account.findUnique({ where: { userId } });
      expect(account?.rotatedAt?.toISOString()).toBe(now.toISOString());
    });

    // The half `resolve-account.test.ts` could not prove: that what rotation
    // *writes* is what the resolver reads.
    it('leaves the retired address routing inside the window and dead after it', async () => {
      const userId = await makeUser('grace@example.com', 'u-gra00001@in.nevarroapp.com');
      const now = new Date('2026-08-14T12:00:00.000Z');
      const next = await rotateInboundAddress(db, userId, DOMAIN, { now, graceDays: 30 });

      const inside = await resolveAccountFromRecipient(
        { prisma: db, now: () => new Date(now.getTime() + 10 * DAY) },
        { envelope: 'u-gra00001@in.nevarroapp.com' },
      );
      expect(inside?.userId).toBe(userId);
      expect(inside?.viaRetiredAddress).toBe(true);

      const outside = await resolveAccountFromRecipient(
        { prisma: db, now: () => new Date(now.getTime() + 31 * DAY) },
        { envelope: 'u-gra00001@in.nevarroapp.com' },
      );
      expect(outside).toBeNull();

      // The new address routes throughout, and is not marked as retired.
      const fresh = await resolveAccountFromRecipient(
        { prisma: db, now: () => new Date(now.getTime() + 31 * DAY) },
        { envelope: next },
      );
      expect(fresh?.userId).toBe(userId);
      expect(fresh?.viaRetiredAddress).toBe(false);
    });

    it('refuses a second rotation while an earlier window is still open', async () => {
      const userId = await makeUser('twice@example.com', 'u-twi00001@in.nevarroapp.com');
      const now = new Date('2026-08-14T12:00:00.000Z');
      await rotateInboundAddress(db, userId, DOMAIN, { now, graceDays: 90 });

      await expect(
        rotateInboundAddress(db, userId, DOMAIN, { now: new Date(now.getTime() + 3 * DAY) }),
      ).rejects.toBeInstanceOf(RotationWindowOpenError);

      // And refusing must not have half-written anything.
      const rows = await db.accountAddress.findMany({ where: { account: { userId } } });
      expect(rows).toHaveLength(2);
    });

    it('allows a second rotation once the first window has expired', async () => {
      const userId = await makeUser('later@example.com', 'u-lat00001@in.nevarroapp.com');
      const now = new Date('2026-08-14T12:00:00.000Z');
      await rotateInboundAddress(db, userId, DOMAIN, { now, graceDays: 30 });

      await expect(
        rotateInboundAddress(db, userId, DOMAIN, { now: new Date(now.getTime() + 31 * DAY) }),
      ).resolves.toMatch(/@in\.nevarroapp\.com$/);
    });

    it('stacks a second live address when forced, which is why it refuses by default', async () => {
      const userId = await makeUser('forced@example.com', 'u-for00001@in.nevarroapp.com');
      const now = new Date('2026-08-14T12:00:00.000Z');
      const second = await rotateInboundAddress(db, userId, DOMAIN, { now, graceDays: 90 });
      const third = await rotateInboundAddress(db, userId, DOMAIN, {
        now: new Date(now.getTime() + 3 * DAY),
        graceDays: 90,
        force: true,
      });

      // All three route at once — the exact outcome the default guard prevents.
      const at = new Date(now.getTime() + 10 * DAY);
      for (const address of ['u-for00001@in.nevarroapp.com', second, third]) {
        const resolved = await resolveAccountFromRecipient(
          { prisma: db, now: () => at },
          { envelope: address },
        );
        expect(resolved?.userId).toBe(userId);
      }
    });
  });

  describe('getRotationStatus', () => {
    it('reports never-rotated for a fresh account', async () => {
      const userId = await makeUser('fresh@example.com', 'u-fre00001@in.nevarroapp.com');
      expect(await getRotationStatus(db, userId)).toEqual({ rotatedAt: null, openWindows: [] });
    });

    it('lists only the windows that are still open', async () => {
      const userId = await makeUser('windows@example.com', 'u-win00001@in.nevarroapp.com');
      const now = new Date('2026-08-14T12:00:00.000Z');
      await rotateInboundAddress(db, userId, DOMAIN, { now, graceDays: 30 });
      await rotateInboundAddress(db, userId, DOMAIN, {
        now: new Date(now.getTime() + 1 * DAY),
        graceDays: 30,
        force: true,
      });

      const during = await getRotationStatus(db, userId, new Date(now.getTime() + 10 * DAY));
      expect(during.openWindows).toHaveLength(2);
      // Newest first.
      expect(during.openWindows[0]!.retiredAt.getTime()).toBeGreaterThan(
        during.openWindows[1]!.retiredAt.getTime(),
      );

      const after = await getRotationStatus(db, userId, new Date(now.getTime() + 60 * DAY));
      expect(after.openWindows).toEqual([]);
      expect(after.rotatedAt).not.toBeNull();
    });
  });

  describe('disableAccount / reenableAccount', () => {
    it('round-trips the status and clears disabledAt on the way back', async () => {
      const userId = await makeUser('suspend@example.com', 'u-sus00001@in.nevarroapp.com');

      await disableAccount(db, userId);
      const suspended = await db.account.findUnique({ where: { userId } });
      expect(suspended?.status).toBe('SUSPENDED');
      expect(suspended?.disabledAt).not.toBeNull();

      await reenableAccount(db, userId);
      const active = await db.account.findUnique({ where: { userId } });
      expect(active?.status).toBe('ACTIVE');
      // Not kept as history: the column means "since when is this off", so a
      // stale timestamp on an ACTIVE row would only mislead.
      expect(active?.disabledAt).toBeNull();
    });

    // Worth pinning explicitly, because it is the only thing suspension does on
    // its own. Under INGEST_MODE=master (the default) the ingestion worker uses
    // this resolution for *attribution* and still fans an edition out to every
    // ACTIVE subscription — so suspending does not stop delivery there. See
    // `followups/account-entity-loose-ends.md`.
    it('stops the account resolving from its own address, and resumes on re-enable', async () => {
      const userId = await makeUser('resolve@example.com', 'u-res00001@in.nevarroapp.com');
      const envelope = { envelope: 'u-res00001@in.nevarroapp.com' };

      expect((await resolveAccountFromRecipient({ prisma: db }, envelope))?.userId).toBe(userId);

      await disableAccount(db, userId);
      expect(await resolveAccountFromRecipient({ prisma: db }, envelope)).toBeNull();

      await reenableAccount(db, userId);
      expect((await resolveAccountFromRecipient({ prisma: db }, envelope))?.userId).toBe(userId);
    });
  });
});
