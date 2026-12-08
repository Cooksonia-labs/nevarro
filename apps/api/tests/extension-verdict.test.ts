import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';
import { computeVerdict } from '../src/services/extension-verdict.js';

describe('computeVerdict', () => {
  let prisma: PrismaClient;

  beforeAll(async () => {
    prisma = await setupTestDb();
  });
  afterAll(async () => {
    await teardownTestDb();
  });
  beforeEach(async () => {
    await prisma.subscription.deleteMany();
    await prisma.newsletterSender.deleteMany();
    await prisma.user.deleteMany();
  });

  async function makeUser(email = 'u@example.com') {
    return prisma.user.create({
      data: { email },
    });
  }

  async function makeSender(
    over: Partial<{
      fromEmail: string;
      fromName: string;
      domain: string;
      category: string | null;
      costCents: number | null;
    }> = {},
  ) {
    return prisma.newsletterSender.create({
      data: {
        fromEmail: over.fromEmail ?? 'ben@stratechery.com',
        fromName: over.fromName ?? 'Stratechery',
        domain: over.domain ?? 'stratechery.com',
        category: over.category === undefined ? 'tech' : over.category,
        costCents: over.costCents === undefined ? 1200 : over.costCents,
      },
    });
  }

  it('returns "none" for an unknown domain', async () => {
    const user = await makeUser();
    const v = await computeVerdict({ prisma }, user.id, {
      kind: 'site',
      domain: 'unknown.example',
    });
    expect(v.kind).toBe('none');
  });

  it('returns "subscribed" when the user already subscribes', async () => {
    const user = await makeUser();
    const sender = await makeSender();
    await prisma.subscription.create({ data: { userId: user.id, senderId: sender.id } });
    const v = await computeVerdict({ prisma }, user.id, {
      kind: 'site',
      domain: 'stratechery.com',
    });
    expect(v.kind).toBe('subscribed');
    expect(v.newsletter?.name).toBe('Stratechery');
  });

  it('returns "cheaper" when a cheaper same-category sender exists', async () => {
    const user = await makeUser();
    await makeSender({
      fromEmail: 'a@expensive.com',
      domain: 'expensive.com',
      category: 'tech',
      costCents: 2000,
      fromName: 'Pricey',
    });
    await makeSender({
      fromEmail: 'b@cheap.com',
      domain: 'cheap.com',
      category: 'tech',
      costCents: 500,
      fromName: 'Thrifty',
    });
    const v = await computeVerdict({ prisma }, user.id, { kind: 'site', domain: 'expensive.com' });
    expect(v.kind).toBe('cheaper');
    expect(v.alternative?.name).toBe('Thrifty');
    expect(v.monthlySavingsCents).toBe(1500);
  });

  it('returns "new" for a known sender with no cheaper alternative', async () => {
    const user = await makeUser();
    await makeSender({
      fromEmail: 'casey@platformer.news',
      domain: 'platformer.news',
      category: 'media',
      costCents: 1000,
      fromName: 'Platformer',
    });
    const v = await computeVerdict({ prisma }, user.id, {
      kind: 'mail',
      senderEmail: 'casey@platformer.news',
    });
    expect(v.kind).toBe('new');
  });

  it('returns "better-value" when a same-category newsletter is more widely read', async () => {
    const reader = await makeUser('reader@example.com');
    // The free, niche newsletter the reader is currently browsing.
    await makeSender({
      fromEmail: 'a@niche.example',
      domain: 'niche.example',
      category: 'finance',
      costCents: 0,
      fromName: 'Niche Finance',
    });
    // A free same-category newsletter many other users actively read.
    const popular = await makeSender({
      fromEmail: 'b@popular.example',
      domain: 'popular.example',
      category: 'finance',
      costCents: 0,
      fromName: 'Popular Finance',
    });
    for (let i = 0; i < 3; i += 1) {
      const other = await makeUser(`other${i}@example.com`);
      await prisma.subscription.create({ data: { userId: other.id, senderId: popular.id } });
    }

    const v = await computeVerdict({ prisma }, reader.id, {
      kind: 'site',
      domain: 'niche.example',
    });
    expect(v.kind).toBe('better-value');
    expect(v.alternative?.name).toBe('Popular Finance');
    expect(v.alternative?.reason).toContain('finance');
  });
});
