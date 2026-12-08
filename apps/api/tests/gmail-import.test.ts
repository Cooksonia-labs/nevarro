import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';
import {
  importNewsletterSenders,
  isNewsletterHeaders,
  parseFromHeader,
  summarizeNewsletterSenders,
} from '../src/services/gmail-import.js';

describe('parseFromHeader', () => {
  it('parses "Name <email>"', () => {
    expect(parseFromHeader('"Stratechery" <ben@stratechery.com>')).toEqual({
      fromEmail: 'ben@stratechery.com',
      fromName: 'Stratechery',
      domain: 'stratechery.com',
    });
  });

  it('parses a bare address and derives a name', () => {
    expect(parseFromHeader('news@beehiiv.com')).toEqual({
      fromEmail: 'news@beehiiv.com',
      fromName: 'news',
      domain: 'beehiiv.com',
    });
  });

  it('returns null for garbage', () => {
    expect(parseFromHeader('not-an-email')).toBeNull();
  });
});

describe('isNewsletterHeaders', () => {
  it('detects list/bulk headers', () => {
    expect(isNewsletterHeaders({ 'list-unsubscribe': '<https://x/u>' })).toBe(true);
    expect(isNewsletterHeaders({ 'list-id': 'news.x.com' })).toBe(true);
    expect(isNewsletterHeaders({ precedence: 'bulk' })).toBe(true);
  });

  it('treats personal mail (no list headers) as not a newsletter', () => {
    expect(isNewsletterHeaders({ from: 'mom@example.com', subject: 'hi' })).toBe(false);
  });
});

describe('summarizeNewsletterSenders', () => {
  it('keeps only newsletters, dedupes by sender, counts, and sorts by volume', () => {
    const out = summarizeNewsletterSenders([
      { headers: { from: 'a@x.com', 'list-id': 'x' } },
      { headers: { from: 'a@x.com', 'list-id': 'x' } },
      { headers: { from: 'b@y.com', 'list-unsubscribe': '<u>' } },
      { headers: { from: 'mom@example.com' } }, // personal → dropped
    ]);
    expect(out).toEqual([
      { fromEmail: 'a@x.com', fromName: 'a', domain: 'x.com', messageCount: 2 },
      { fromEmail: 'b@y.com', fromName: 'b', domain: 'y.com', messageCount: 1 },
    ]);
  });
});

describe('importNewsletterSenders', () => {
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

  it('creates senders + subscriptions and is idempotent', async () => {
    const user = await prisma.user.create({
      data: { email: 'u@example.com' },
    });
    const senders = [
      { fromEmail: 'ben@stratechery.com', fromName: 'Stratechery', domain: 'stratechery.com' },
      { fromEmail: 'matt@bloomberg.net', fromName: 'Money Stuff', domain: 'bloomberg.net' },
    ];

    const first = await importNewsletterSenders({ prisma }, user.id, senders);
    expect(first).toEqual({ imported: 2, alreadySubscribed: 0 });
    expect(await prisma.subscription.count({ where: { userId: user.id } })).toBe(2);

    // Re-running imports nothing new.
    const second = await importNewsletterSenders({ prisma }, user.id, senders);
    expect(second).toEqual({ imported: 0, alreadySubscribed: 2 });
    expect(await prisma.newsletterSender.count()).toBe(2);
  });
});
