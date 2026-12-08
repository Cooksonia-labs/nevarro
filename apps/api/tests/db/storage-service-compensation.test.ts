import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { storeEmailIssue } from '../../src/services/email/storage-service.js';
import { parsedEmailFixture, sanitizedFixture } from '../helpers/email-fixtures.js';
import { setupTestDb, teardownTestDb } from '../helpers/test-db.js';
import { stubSigner } from '../helpers/test-server.js';

/**
 * `storeEmailIssue` creates the row at `htmlStorageKey: 'pending'`, then
 * uploads, then updates. Without a compensating delete, an upload failure
 * leaves a row that can never load in the reader — and because `contentHash` is
 * unique, every later redelivery of that edition short-circuits at the
 * `created: false` branch, so the upload is never retried. Permanently
 * unreadable, silently.
 */
describe('storeEmailIssue upload failure', () => {
  let db: PrismaClient;
  let senderId: string;

  beforeAll(async () => {
    db = await setupTestDb();
  });

  afterAll(async () => {
    await teardownTestDb();
  });

  beforeEach(async () => {
    await db.newsletterIssue.deleteMany();
    await db.newsletterSender.deleteMany();
    const sender = await db.newsletterSender.create({
      data: { fromEmail: 'news@example.com', fromName: 'News', domain: 'example.com' },
      select: { id: true },
    });
    senderId = sender.id;
  });

  const parsed = parsedEmailFixture({
    subject: 'Edition one',
    contentHash: 'hash-compensation-1',
    date: new Date(),
  });
  const sanitized = sanitizedFixture({ sanitizedHtml: '<p>hello</p>' });

  it('leaves no unreadable row behind when the upload throws', async () => {
    const signer = stubSigner({
      putObject: async () => {
        throw new Error('R2 unavailable');
      },
    });

    await expect(
      storeEmailIssue({ prisma: db, signer }, { senderId, parsed, sanitized }),
    ).rejects.toThrow('R2 unavailable');

    // The row must be gone, not stranded at htmlStorageKey='pending'.
    expect(await db.newsletterIssue.count()).toBe(0);
  });

  it('so a later redelivery can still store the edition', async () => {
    const failing = stubSigner({
      putObject: async () => {
        throw new Error('R2 unavailable');
      },
    });
    await expect(
      storeEmailIssue({ prisma: db, signer: failing }, { senderId, parsed, sanitized }),
    ).rejects.toThrow();

    const uploaded: string[] = [];
    const working = stubSigner({
      putObject: async (key: string) => {
        uploaded.push(key);
      },
    });
    const result = await storeEmailIssue(
      { prisma: db, signer: working },
      { senderId, parsed, sanitized },
    );

    expect(result.created).toBe(true);
    expect(uploaded).toHaveLength(2);
    const issue = await db.newsletterIssue.findFirstOrThrow({
      select: { htmlStorageKey: true },
    });
    expect(issue.htmlStorageKey).not.toBe('pending');
  });
});
