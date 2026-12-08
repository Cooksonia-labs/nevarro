import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { createTestServer } from './helpers/test-server.js';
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
  if (res.statusCode !== 201) throw new Error(`register failed: ${res.statusCode} ${res.body}`);
  return cookieHeader(res);
}

interface PinnedResponse {
  stack: { id: string; title: string; itemCount: number } | null;
}

describe('pinned stack', () => {
  let app: FastifyInstance;
  let prisma: PrismaClient;
  let cookie: string;
  let otherCookie: string;

  async function createStack(withCookie: string, title: string): Promise<string> {
    const res = await app.inject({
      method: 'POST',
      url: '/stacks',
      headers: { cookie: withCookie },
      payload: { title },
    });
    if (res.statusCode !== 201) throw new Error(`create failed: ${res.statusCode} ${res.body}`);
    return (res.json() as { id: string }).id;
  }

  function getPinned(withCookie = cookie) {
    return app.inject({ method: 'GET', url: '/stacks/pinned', headers: { cookie: withCookie } });
  }

  function setPinned(stackId: string | null, withCookie = cookie) {
    return app.inject({
      method: 'PUT',
      url: '/stacks/pinned',
      headers: { cookie: withCookie },
      payload: { stackId },
    });
  }

  beforeAll(async () => {
    prisma = await setupTestDb();
    app = await createTestServer({ prisma });
  });

  afterAll(async () => {
    await app.close();
    await teardownTestDb();
  });

  beforeEach(async () => {
    await prisma.stackSave.deleteMany();
    await prisma.stackItem.deleteMany();
    await prisma.user.updateMany({ data: { pinnedStackId: null } });
    await prisma.stack.deleteMany();
    await prisma.user.deleteMany();
    cookie = await registerUser(app, 'pinner@example.com');
    otherCookie = await registerUser(app, 'stranger@example.com');
  });

  it('starts with nothing pinned', async () => {
    const res = await getPinned();
    expect(res.statusCode).toBe(200);
    expect((res.json() as PinnedResponse).stack).toBeNull();
  });

  it('pins a stack the reader owns and reads it back', async () => {
    const stackId = await createStack(cookie, 'Monday reading');

    const put = await setPinned(stackId);
    expect(put.statusCode).toBe(200);
    expect((put.json() as PinnedResponse).stack?.id).toBe(stackId);

    const get = await getPinned();
    expect((get.json() as PinnedResponse).stack?.title).toBe('Monday reading');
  });

  // The pin is a single nullable FK, so this is a database guarantee rather
  // than something the service has to keep true — but the endpoint is what
  // makes it observable, so pin it here.
  it('replaces the previous pin rather than accumulating', async () => {
    const first = await createStack(cookie, 'First');
    const second = await createStack(cookie, 'Second');

    await setPinned(first);
    await setPinned(second);

    const get = await getPinned();
    expect((get.json() as PinnedResponse).stack?.id).toBe(second);
  });

  it('clears the pin when sent null', async () => {
    const stackId = await createStack(cookie, 'Briefly pinned');
    await setPinned(stackId);

    const put = await setPinned(null);
    expect(put.statusCode).toBe(200);
    expect((put.json() as PinnedResponse).stack).toBeNull();
    expect((await getPinned().then((r) => r.json() as PinnedResponse)).stack).toBeNull();
  });

  // 404 rather than 403, matching every other stack read: a stranger must not
  // be able to learn that someone else's stack exists.
  it("refuses to pin a stranger's stack, as a 404", async () => {
    const theirs = await createStack(otherCookie, 'Not yours');

    const res = await setPinned(theirs);
    expect(res.statusCode).toBe(404);

    const get = await getPinned();
    expect((get.json() as PinnedResponse).stack).toBeNull();
  });

  it('lets a reader pin a public stack they saved', async () => {
    const theirs = await createStack(otherCookie, 'Shared collection');
    await prisma.stack.update({ where: { id: theirs }, data: { visibility: 'PUBLIC' } });
    const me = await prisma.user.findUniqueOrThrow({ where: { email: 'pinner@example.com' } });
    await prisma.stackSave.create({ data: { userId: me.id, stackId: theirs } });

    const res = await setPinned(theirs);
    expect(res.statusCode).toBe(200);
    expect((res.json() as PinnedResponse).stack?.id).toBe(theirs);
  });

  // The FK is `SetNull`, so deleting the stack must clear the pin and leave the
  // account alone — never the other way round.
  it('clears the pin when the pinned stack is deleted', async () => {
    const stackId = await createStack(cookie, 'Doomed');
    await setPinned(stackId);

    const del = await app.inject({
      method: 'DELETE',
      url: `/stacks/${stackId}`,
      headers: { cookie },
    });
    expect(del.statusCode).toBe(204);

    const me = await prisma.user.findUnique({ where: { email: 'pinner@example.com' } });
    expect(me).not.toBeNull();
    expect(me?.pinnedStackId).toBeNull();
    expect((await getPinned().then((r) => r.json() as PinnedResponse)).stack).toBeNull();
  });

  // A stack unsaved (or made private again) after being pinned leaves a stale
  // FK that no delete clears. Home must simply stop showing it.
  it('reports nothing pinned once the reader loses access', async () => {
    const theirs = await createStack(otherCookie, 'Rescinded');
    await prisma.stack.update({ where: { id: theirs }, data: { visibility: 'PUBLIC' } });
    const me = await prisma.user.findUniqueOrThrow({ where: { email: 'pinner@example.com' } });
    await prisma.stackSave.create({ data: { userId: me.id, stackId: theirs } });
    await setPinned(theirs);

    await prisma.stackSave.deleteMany({ where: { userId: me.id, stackId: theirs } });

    const get = await getPinned();
    expect((get.json() as PinnedResponse).stack).toBeNull();
  });

  it('requires a session', async () => {
    const res = await app.inject({ method: 'GET', url: '/stacks/pinned' });
    expect(res.statusCode).toBe(401);
  });

  // `/stacks/pinned` has to resolve before the `/stacks/:id` param route, or
  // "pinned" is read as a stack id and this 404s.
  it('does not collide with the /stacks/:id param route', async () => {
    const res = await getPinned();
    expect(res.statusCode).toBe(200);
  });
});
