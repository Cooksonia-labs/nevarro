import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { resolveAccountFromRecipient } from '../../src/services/accounts/resolve-account.js';
import { setupTestDb, teardownTestDb } from '../helpers/test-db.js';

const DAY = 24 * 60 * 60 * 1000;

describe('resolveAccountFromRecipient', () => {
  let db: PrismaClient;
  let userId: string;
  let accountId: string;

  beforeAll(async () => {
    db = await setupTestDb();

    const user = await db.user.create({
      data: {
        email: 'router@example.com',
        passwordHash: 'scrypt$dummy$dummy$dummy',
        account: {
          create: {
            publicId: 'acc_00000000000000000000000000000001',
            addresses: { create: { address: 'u-router01@in.nevarroapp.com', isPrimary: true } },
          },
        },
      },
      select: { id: true, account: { select: { id: true } } },
    });
    userId = user.id;
    accountId = user.account?.id ?? '';
  });

  afterAll(async () => {
    await teardownTestDb();
  });

  it('resolves the account that owns the recipient address', async () => {
    const resolved = await resolveAccountFromRecipient(
      { prisma: db },
      {
        envelope: 'u-router01@in.nevarroapp.com',
      },
    );
    expect(resolved).toMatchObject({ accountId, userId, viaRetiredAddress: false });
  });

  it('resolves case-insensitively and through a display name', async () => {
    const resolved = await resolveAccountFromRecipient(
      { prisma: db },
      {
        envelope: 'Nevarro Reader <U-ROUTER01@IN.NEVARROAPP.COM>',
      },
    );
    expect(resolved?.userId).toBe(userId);
  });

  // A per-source alias must land on the account that owns the bare address.
  it('resolves a +tag alias to the owning account', async () => {
    const resolved = await resolveAccountFromRecipient(
      { prisma: db },
      {
        envelope: 'u-router01+stratechery@in.nevarroapp.com',
      },
    );
    expect(resolved?.accountId).toBe(accountId);
  });

  // `IN` returns rows in planner order, so without an explicit re-sort a mixed
  // candidate list resolves arbitrarily — the envelope recipient must win.
  it('prefers the earlier candidate when several match', async () => {
    const other = await db.user.create({
      data: {
        email: 'second@example.com',
        passwordHash: 'scrypt$dummy$dummy$dummy',
        account: {
          create: {
            publicId: 'acc_00000000000000000000000000000002',
            addresses: { create: { address: 'u-router02@in.nevarroapp.com', isPrimary: true } },
          },
        },
      },
      select: { id: true },
    });

    const envelopeFirst = await resolveAccountFromRecipient(
      { prisma: db },
      {
        envelope: 'u-router02@in.nevarroapp.com',
        headers: ['u-router01@in.nevarroapp.com'],
      },
    );
    expect(envelopeFirst?.userId).toBe(other.id);

    const reversed = await resolveAccountFromRecipient(
      { prisma: db },
      {
        envelope: 'u-router01@in.nevarroapp.com',
        headers: ['u-router02@in.nevarroapp.com'],
      },
    );
    expect(reversed?.userId).toBe(userId);
  });

  it('returns null for an address nobody holds', async () => {
    expect(
      await resolveAccountFromRecipient({ prisma: db }, { envelope: 'ingest@in.nevarroapp.com' }),
    ).toBeNull();
  });

  // Every other fixture in this file is lowercase, which is why a whole class
  // of case bugs stayed invisible here: the column is CITEXT and minted tokens
  // draw from an alphabet including A–Z, so Postgres matches case-insensitively
  // and hands the value back *as stored*. Anything comparing a stored address
  // against a normalized one has to normalize first.
  //
  // Scope note: this pins `viaEnvelope`, which is the security-relevant half.
  // The sibling `rank` bug (raw lookup missing, `?? 0` collapsing every
  // comparison to a tie) is fixed alongside it but is *not* asserted here — its
  // failure mode is a tie broken by planner order, so any test of it would be
  // asserting Postgres's row order rather than our logic.
  it('reports viaEnvelope when the stored address carries uppercase', async () => {
    const mixed = await db.user.create({
      data: {
        email: 'mixedcase@example.com',
        passwordHash: 'scrypt$dummy$dummy$dummy',
        account: {
          create: {
            publicId: 'acc_00000000000000000000000000000009',
            addresses: { create: { address: 'u-RoUtEr09@in.nevarroapp.com', isPrimary: true } },
          },
        },
      },
      select: { id: true },
    });

    // Envelope = the mixed-case account, header = the other one. The envelope
    // must win; before the fix both ranked 0 and the planner picked.
    const resolved = await resolveAccountFromRecipient(
      { prisma: db },
      {
        envelope: 'u-router09@in.nevarroapp.com',
        headers: ['u-router01@in.nevarroapp.com'],
      },
    );
    expect(resolved?.userId).toBe(mixed.id);
    expect(resolved?.viaEnvelope).toBe(true);
  });

  // The trust boundary. `To:` is sender-written, so a header match must be
  // reported as such — the ingestion worker keys "may this create a
  // subscription?" off exactly this flag.
  it('marks a header-only match as not via the envelope', async () => {
    const resolved = await resolveAccountFromRecipient(
      { prisma: db },
      {
        envelope: 'ingest@in.nevarroapp.com', // the shared master-mode address: owned by nobody
        headers: ['u-router01@in.nevarroapp.com'],
      },
    );
    expect(resolved?.userId).toBe(userId);
    expect(resolved?.viaEnvelope).toBe(false);
  });

  it('returns null when there is nothing addressable', async () => {
    expect(
      await resolveAccountFromRecipient(
        { prisma: db },
        { envelope: null, headers: [undefined, ''] },
      ),
    ).toBeNull();
  });

  describe('a retired address', () => {
    const retired = 'u-retired1@in.nevarroapp.com';

    beforeAll(async () => {
      await db.accountAddress.create({
        data: {
          accountId,
          address: retired,
          isPrimary: false,
          retiredAt: new Date(Date.now() - 10 * DAY),
          graceUntil: new Date(Date.now() + 80 * DAY),
        },
      });
    });

    // The entire point of rotation being survivable: publishers still holding
    // the old address keep reaching the reader.
    it('still routes inside its grace window, flagged as retired', async () => {
      const resolved = await resolveAccountFromRecipient({ prisma: db }, { envelope: retired });
      expect(resolved).toMatchObject({ accountId, userId, viaRetiredAddress: true });
    });

    it('stops routing once the window closes', async () => {
      const later = new Date(Date.now() + 200 * DAY);
      const resolved = await resolveAccountFromRecipient(
        { prisma: db, now: () => later },
        { envelope: retired },
      );
      expect(resolved).toBeNull();
    });
  });

  // The reservation guarantee: a deleted account leaves its address behind so
  // it is never re-issued, but nothing resolves to it.
  it('refuses a tombstone left by a deleted account', async () => {
    const doomed = await db.user.create({
      data: {
        email: 'doomed@example.com',
        passwordHash: 'scrypt$dummy$dummy$dummy',
        account: {
          create: {
            publicId: 'acc_00000000000000000000000000000003',
            addresses: { create: { address: 'u-doomed01@in.nevarroapp.com', isPrimary: true } },
          },
        },
      },
      select: { id: true },
    });

    await db.user.delete({ where: { id: doomed.id } });

    const survivor = await db.accountAddress.findUnique({
      where: { address: 'u-doomed01@in.nevarroapp.com' },
    });
    expect(survivor).not.toBeNull();
    expect(survivor?.accountId).toBeNull();

    expect(
      await resolveAccountFromRecipient(
        { prisma: db },
        { envelope: 'u-doomed01@in.nevarroapp.com' },
      ),
    ).toBeNull();
  });

  it('refuses a suspended account', async () => {
    await db.account.update({ where: { id: accountId }, data: { status: 'SUSPENDED' } });
    expect(
      await resolveAccountFromRecipient(
        { prisma: db },
        { envelope: 'u-router01@in.nevarroapp.com' },
      ),
    ).toBeNull();
    await db.account.update({ where: { id: accountId }, data: { status: 'ACTIVE' } });
  });
});
