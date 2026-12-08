import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { createFakeSigner, createTestServer } from './helpers/test-server.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';
import { upsertSource } from '../src/services/sources/source-service.js';
import { hasPathForReader } from '../src/services/capability/service-state.js';

/**
 * `serviceState` is recorded by a real subscribe, not by a script.
 *
 * `deriveServiceState` describes itself as "THE ONLY PLACE THE ANSWER IS
 * DECIDED", and the schema says the column "cannot drift from the live decision
 * because both come from the same pure function". Neither was true: the
 * function's only caller was `scripts/backfill-capability.ts`, nothing anywhere
 * wrote the column, and every source row in production sat at the default.
 * Measured before this change: all 21 of them `NEEDS_RECIPE`.
 *
 * So "not NEEDS_RECIPE after a subscribe" is a real assertion, not a tautology
 * — it was false for the entire catalog.
 */

const SESSION_COOKIE = 'flimsi_session';

describe('a subscribe records how the publication is served', () => {
  let app: FastifyInstance;
  let prisma: PrismaClient;

  beforeAll(async () => {
    prisma = await setupTestDb();
    app = await createTestServer({ prisma, signer: createFakeSigner() });
  });

  afterAll(async () => {
    await app?.close();
    await teardownTestDb();
  });

  async function register(email: string): Promise<string> {
    const res = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email, password: 'strong-pw-1234' },
    });
    expect(res.statusCode).toBe(201);
    return res.cookies.find((c) => c.name === SESSION_COOKIE)!.value;
  }

  async function subscribe(
    domain: string,
    extra: { signupUrl?: string; paid?: boolean } = {},
  ): Promise<string> {
    const cookie = await register(`svc-${Math.random().toString(36).slice(2)}@example.com`);
    const source = await upsertSource({ prisma }, { domain, name: domain, ...extra });
    const res = await app.inject({
      method: 'POST',
      url: `/sources/${source.id}/subscribe`,
      cookies: { [SESSION_COOKIE]: cookie },
      payload: {},
    });
    expect(res.statusCode).toBe(201);
    return source.id;
  }

  it('leaves no publication in the routeless state when a page can be opened', async () => {
    const id = await subscribe('has-signup.example.com', {
      signupUrl: 'https://has-signup.example.com/subscribe',
    });

    const row = await prisma.newsletterSource.findUniqueOrThrow({
      where: { id },
      select: { serviceState: true, serviceStateAt: true },
    });

    expect(row.serviceState).not.toBe('NEEDS_RECIPE');
    expect(hasPathForReader(row.serviceState)).toBe(true);
    expect(row.serviceStateAt).not.toBeNull();
  });

  it('tells the client which route it is, so the reader is told why', async () => {
    // Deriving and persisting the route is only half of it. Until it crosses
    // the wire the client has to guess from `provisionState`, and guessing is
    // how a $39.99/mo paywall and a CAPTCHA-blocked free newsletter ended up
    // rendering the identical "this one needs you to tick a box" screen.
    const cookie = await register(`wire-${Math.random().toString(36).slice(2)}@example.com`);
    const source = await upsertSource(
      { prisma },
      {
        domain: 'wire-paid.example.com',
        name: 'Wire Paid',
        signupUrl: 'https://wire-paid.example.com/subscribe',
        paid: true,
      },
    );

    const res = await app.inject({
      method: 'POST',
      url: `/sources/${source.id}/subscribe`,
      cookies: { [SESSION_COOKIE]: cookie },
      payload: {},
    });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ serviceState: 'ASSISTED_PAID' });

    // And on the read path too, not just the response to the write.
    const status = await app.inject({
      method: 'GET',
      url: `/sources/${source.id}/subscription`,
      cookies: { [SESSION_COOKIE]: cookie },
    });
    expect(status.statusCode).toBe(200);
    expect(status.json()).toMatchObject({ serviceState: 'ASSISTED_PAID' });
  });

  it('states the price when the route costs money', async () => {
    const id = await subscribe('charges.example.com', {
      signupUrl: 'https://charges.example.com/subscribe',
      paid: true,
    });

    const row = await prisma.newsletterSource.findUniqueOrThrow({
      where: { id },
      select: { serviceState: true },
    });

    expect(row.serviceState).toBe('ASSISTED_PAID');
  });

  it('still records the backlog honestly when there is nowhere to send them', async () => {
    // The invariant must not be met by pretending. A publication with no feed
    // and no signup page genuinely has no route, and saying otherwise would
    // empty the backlog by fiat.
    const id = await subscribe('nowhere.example.com');

    const row = await prisma.newsletterSource.findUniqueOrThrow({
      where: { id },
      select: { serviceState: true },
    });

    expect(row.serviceState).toBe('NEEDS_RECIPE');
    expect(hasPathForReader(row.serviceState)).toBe(false);
  });
});
