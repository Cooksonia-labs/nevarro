import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { createFakeSigner, createTestServer } from './helpers/test-server.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';

/**
 * `GET /s/:token/images?u=` takes a base64url-encoded absolute URL that carries
 * no signature and no relationship to the share token — so validating the token
 * proves nothing about the target. Anyone can mint a token via `POST /shares`,
 * which makes this an UNAUTHENTICATED fetch from the API's network position.
 */
function encodeTarget(url: string): string {
  return Buffer.from(url, 'utf8').toString('base64url');
}

async function seedShare(prisma: PrismaClient): Promise<string> {
  const user = await prisma.user.create({
    data: { email: `sharer-${Math.random().toString(36).slice(2)}@example.com` },
    select: { id: true },
  });
  const sender = await prisma.newsletterSender.create({
    data: {
      fromEmail: `writer-${Math.random().toString(36).slice(2)}@stratechery.com`,
      fromName: 'Stratechery',
      domain: 'stratechery.com',
    },
    select: { id: true },
  });
  const issue = await prisma.newsletterIssue.create({
    data: {
      senderId: sender.id,
      subject: 'The Aggregation Edition',
      htmlStorageKey: `issues/${sender.id}/original.html`,
      receivedAt: new Date(),
    },
    select: { id: true },
  });
  const share = await prisma.share.create({
    data: {
      issueId: issue.id,
      createdById: user.id,
      token: `tok-${Math.random().toString(36).slice(2)}`,
      expiresAt: new Date(Date.now() + 7 * 24 * 3600 * 1000),
    },
    select: { token: true },
  });
  return share.token;
}

describe('GET /s/:token/images (public image proxy)', () => {
  let app: FastifyInstance;
  let prisma: PrismaClient;

  beforeAll(async () => {
    prisma = await setupTestDb();
    app = await createTestServer({ prisma, signer: createFakeSigner() });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    await teardownTestDb();
  });

  beforeEach(async () => {
    await prisma.share.deleteMany();
    await prisma.newsletterIssue.deleteMany();
    await prisma.newsletterSender.deleteMany();
    await prisma.user.deleteMany();
  });

  it.each([
    ['loopback', 'http://127.0.0.1:8090/internal'],
    ['link-local metadata', 'http://169.254.169.254/latest/meta-data/'],
    ['private range', 'http://10.0.0.5/admin'],
    ['ipv6 loopback', 'http://[::1]/internal'],
  ])('refuses to proxy a %s address', async (_label, target) => {
    const token = await seedShare(prisma);

    const originalFetch = globalThis.fetch;
    let called = false;
    globalThis.fetch = async () => {
      called = true;
      return new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), {
        status: 200,
        headers: { 'content-type': 'image/png' },
      });
    };
    try {
      const res = await app.inject({
        method: 'GET',
        // No credentials on purpose — a valid token is the only thing needed.
        url: `/s/${token}/images?u=${encodeTarget(target)}`,
      });
      expect(res.statusCode).not.toBe(200);
      // Rejected before any request left the process.
      expect(called).toBe(false);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
