import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { setupTestDb, teardownTestDb } from '../helpers/test-db.js';

describe('User model', () => {
  let db: PrismaClient;

  beforeAll(async () => {
    db = await setupTestDb();
  });

  afterAll(async () => {
    await teardownTestDb();
  });

  it('creates and reads a user with the expected defaults', async () => {
    const created = await db.user.create({
      data: {
        email: 'alice@example.com',
        passwordHash: 'scrypt$dummy$dummy$dummy',
      },
    });

    const found = await db.user.findUnique({ where: { id: created.id } });

    expect(found).not.toBeNull();
    expect(found?.email).toBe('alice@example.com');
    expect(found?.isAdmin).toBe(false);
    expect(found?.timezone).toBe('UTC');
    expect(found?.onboardingStep).toBe(0);
    expect(found?.createdAt).toBeInstanceOf(Date);
  });
});
