import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { createFakeSigner, createTestServer } from './helpers/test-server.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';

function cookieHeader(res: { headers: Record<string, unknown> }): string {
  const raw = res.headers['set-cookie'];
  if (Array.isArray(raw)) return raw.join('; ');
  if (typeof raw === 'string') return raw;
  return '';
}

async function registerUser(app: FastifyInstance, email: string): Promise<string> {
  const res = await app.inject({
    method: 'POST',
    url: '/auth/register',
    payload: { email, password: 'strong-pw-1234' },
  });
  return cookieHeader(res);
}

interface StackDetail {
  id: string;
  token: string;
}
interface CommunityStack {
  id: string;
  token: string;
  saveCount: number;
  saved: boolean;
  curator: { username: string | null; displayName: string | null };
}

describe('community stacks routes', () => {
  let app: FastifyInstance;
  let prisma: PrismaClient;
  let ownerCookie: string;
  let viewerCookie: string;
  let publicStack: StackDetail;
  let privateStack: StackDetail;

  async function createStack(cookie: string, title: string): Promise<StackDetail> {
    const res = await app.inject({
      method: 'POST',
      url: '/stacks',
      headers: { cookie },
      payload: { title },
    });
    return res.json() as StackDetail;
  }

  beforeAll(async () => {
    prisma = await setupTestDb();
    app = await createTestServer({ prisma, signer: createFakeSigner() });

    ownerCookie = await registerUser(app, 'community-owner@example.com');
    viewerCookie = await registerUser(app, 'community-viewer@example.com');
    // Give the owner a public handle so curator attribution has something.
    await prisma.user.update({
      where: { email: 'community-owner@example.com' },
      data: { username: 'curator1', displayName: 'Curator One' },
    });

    publicStack = await createStack(ownerCookie, 'Best AI newsletters');
    await app.inject({
      method: 'POST',
      url: `/stacks/${publicStack.id}/items`,
      headers: { cookie: ownerCookie },
      payload: { domain: 'stratechery.com', name: 'Stratechery', category: 'Tech' },
    });
    await app.inject({
      method: 'PATCH',
      url: `/stacks/${publicStack.id}`,
      headers: { cookie: ownerCookie },
      payload: { visibility: 'PUBLIC' },
    });

    privateStack = await createStack(ownerCookie, 'Private notes');
  });

  afterAll(async () => {
    await app.close();
    await teardownTestDb();
  });

  it('lists public stacks in Explore with curator attribution', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/stacks/explore',
      headers: { cookie: viewerCookie },
    });
    expect(res.statusCode).toBe(200);
    const { stacks } = res.json() as { stacks: CommunityStack[] };
    const found = stacks.find((s) => s.id === publicStack.id);
    expect(found).toBeTruthy();
    expect(found?.curator.username).toBe('curator1');
    expect(found?.saved).toBe(false);
  });

  it('excludes the viewer’s own stacks from Explore', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/stacks/explore',
      headers: { cookie: ownerCookie },
    });
    const { stacks } = res.json() as { stacks: CommunityStack[] };
    expect(stacks.some((s) => s.id === publicStack.id)).toBe(false);
  });

  it('saves and unsaves a stack, tracking saveCount + the Saved shelf', async () => {
    const save = await app.inject({
      method: 'POST',
      url: `/stacks/${publicStack.id}/save`,
      headers: { cookie: viewerCookie },
    });
    expect(save.statusCode).toBe(200);
    expect(save.json()).toEqual({ saved: true, saveCount: 1 });

    const saved = await app.inject({
      method: 'GET',
      url: '/stacks/saved',
      headers: { cookie: viewerCookie },
    });
    expect((saved.json() as { stacks: CommunityStack[] }).stacks.map((s) => s.id)).toContain(
      publicStack.id,
    );

    const explore = await app.inject({
      method: 'GET',
      url: '/stacks/explore',
      headers: { cookie: viewerCookie },
    });
    const found = (explore.json() as { stacks: CommunityStack[] }).stacks.find(
      (s) => s.id === publicStack.id,
    );
    expect(found?.saved).toBe(true);
    expect(found?.saveCount).toBe(1);

    const unsave = await app.inject({
      method: 'DELETE',
      url: `/stacks/${publicStack.id}/save`,
      headers: { cookie: viewerCookie },
    });
    expect(unsave.json()).toEqual({ saved: false, saveCount: 0 });

    const savedAfter = await app.inject({
      method: 'GET',
      url: '/stacks/saved',
      headers: { cookie: viewerCookie },
    });
    expect((savedAfter.json() as { stacks: CommunityStack[] }).stacks).toHaveLength(0);
  });

  it('404s saving a private stack', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/stacks/${privateStack.id}/save`,
      headers: { cookie: viewerCookie },
    });
    expect(res.statusCode).toBe(404);
  });

  it('includes curator on the public stack view', async () => {
    const res = await app.inject({ method: 'GET', url: `/stack/${publicStack.token}` });
    expect(res.statusCode).toBe(200);
    expect((res.json() as { curator: { username: string } }).curator.username).toBe('curator1');
  });
});
