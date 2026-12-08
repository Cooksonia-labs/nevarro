import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { createTestServer } from './helpers/test-server.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';

/**
 * The real Pro-tier routes, in both enforcement states.
 *
 * `billing.test.ts` covers the guard itself against a synthetic route; this
 * covers the actual wiring — that every route behind a Pro row of the pricing
 * matrix carries the preHandler, and that the surfaces which deliberately stay
 * open still do.
 *
 * The open ones matter as much as the gated ones. The RFC 8058 email
 * unsubscribe link, reading a shared stack by token, unpublishing, unsaving and
 * `POST /alternatives/outcome` are all reachable by someone who cannot upgrade
 * — or must not be asked to — so each has an assertion here to stop a guard
 * arriving by copy-paste.
 *
 * Enforcement ships OFF, so the 403 half of this file describes a state no
 * running instance is in yet. That's exactly why it's tested: flipping
 * PLAN_ENFORCEMENT in production should not be the first time anyone finds out
 * what it locks.
 */
// `slug` keeps the generated test emails valid — the URLs contain characters
// that are not legal in a local-part.
const GATED_ROUTES = [
  { slug: 'heatmap', url: '/stats/heatmap' },
  { slug: 'cancel-candidates', url: '/subscriptions/cancel-candidates' },
  {
    slug: 'alternatives',
    url: '/alternatives?fromSenderId=00000000-0000-0000-0000-000000000000',
  },
  { slug: 'stacks-explore', url: '/stacks/explore' },
  { slug: 'stacks-saved', url: '/stacks/saved' },
] as const;

/** Pro rows whose route is a POST. Bodies are irrelevant — the guard is a
 *  preHandler, so it answers before any schema parsing runs. */
const GATED_POSTS = [
  { slug: 'push-subscribe', url: '/push/web/subscribe' },
  {
    slug: 'sub-unsubscribe',
    url: '/subscriptions/00000000-0000-0000-0000-000000000000/unsubscribe',
  },
  { slug: 'source-unsubscribe', url: '/sources/00000000-0000-0000-0000-000000000000/unsubscribe' },
] as const;

describe('pro-tier route gates', () => {
  let prisma: PrismaClient;
  let enforcing: FastifyInstance;
  let permissive: FastifyInstance;

  async function cookieFor(app: FastifyInstance, email: string): Promise<string> {
    const signup = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email, password: 'strongpass1234' },
    });
    expect(signup.statusCode).toBe(201);
    const cookies = signup.headers['set-cookie'] as string | string[];
    return Array.isArray(cookies) ? cookies.join('; ') : cookies;
  }

  beforeAll(async () => {
    prisma = await setupTestDb();
    // The schema pins PLAN_ENFORCEMENT to `false` (no billing provider), so the
    // type says `false`; this suite deliberately drives the dormant gate.
    enforcing = await createTestServer({
      prisma,
      config: { PLAN_ENFORCEMENT: true as unknown as false },
    });
    permissive = await createTestServer({ prisma, config: { PLAN_ENFORCEMENT: false } });
  });

  afterAll(async () => {
    await enforcing.close();
    await permissive.close();
    await teardownTestDb();
  });

  describe('PLAN_ENFORCEMENT off (shipped default)', () => {
    it.each(GATED_ROUTES)('leaves $url open to a FREE user', async ({ slug, url }) => {
      const cookie = await cookieFor(permissive, `open-${slug}@example.com`);
      const res = await permissive.inject({ method: 'GET', url, headers: { cookie } });
      expect(res.statusCode).not.toBe(403);
    });

    it.each(GATED_POSTS)('leaves POST $url open to a FREE user', async ({ slug, url }) => {
      const cookie = await cookieFor(permissive, `openpost-${slug}@example.com`);
      const res = await permissive.inject({
        method: 'POST',
        url,
        payload: {},
        headers: { cookie },
      });
      expect(res.statusCode).not.toBe(403);
    });

    // The whole point of the flag: today a Free account is not capped at all.
    // Goes one past `FREE_STACK_LIMIT` on purpose — at exactly the allowance
    // this would pass whether or not the flag was doing anything.
    it('lets a FREE user create more than the Free allowance', async () => {
      const cookie = await cookieFor(permissive, 'stack-cap-off@example.com');
      for (const title of ['first', 'second', 'third']) {
        const res = await permissive.inject({
          method: 'POST',
          url: '/stacks',
          payload: { title },
          headers: { cookie },
        });
        expect(res.statusCode).toBe(201);
      }
    });
  });

  describe('PLAN_ENFORCEMENT on', () => {
    it.each(GATED_ROUTES)('blocks a FREE user from $url', async ({ slug, url }) => {
      const cookie = await cookieFor(enforcing, `gated-${slug}@example.com`);
      const res = await enforcing.inject({ method: 'GET', url, headers: { cookie } });
      expect(res.statusCode).toBe(403);
      expect(res.json()).toMatchObject({ error: 'upgrade_required', requiredPlan: 'PAID' });
    });

    it.each(GATED_ROUTES)('admits a PAID user to $url', async ({ slug, url }) => {
      const email = `paid-${slug}@example.com`;
      const cookie = await cookieFor(enforcing, email);
      await prisma.user.update({ where: { email }, data: { plan: 'PAID' } });

      const res = await enforcing.inject({ method: 'GET', url, headers: { cookie } });
      expect(res.statusCode).not.toBe(403);
    });

    it.each(GATED_POSTS)('blocks a FREE user from POST $url', async ({ slug, url }) => {
      const cookie = await cookieFor(enforcing, `gatedpost-${slug}@example.com`);
      const res = await enforcing.inject({ method: 'POST', url, payload: {}, headers: { cookie } });
      expect(res.statusCode).toBe(403);
      expect(res.json()).toMatchObject({ error: 'upgrade_required', requiredPlan: 'PAID' });
    });

    describe('the stacks allowance', () => {
      it('lets a FREE user keep two stacks but not a third', async () => {
        const cookie = await cookieFor(enforcing, 'stack-cap-on@example.com');
        for (const title of ['first', 'second']) {
          const res = await enforcing.inject({
            method: 'POST',
            url: '/stacks',
            payload: { title },
            headers: { cookie },
          });
          expect(res.statusCode).toBe(201);
        }

        const third = await enforcing.inject({
          method: 'POST',
          url: '/stacks',
          payload: { title: 'third' },
          headers: { cookie },
        });
        expect(third.statusCode).toBe(403);
        // `limit` rides along so the upgrade prompt can say "two", not a number
        // the client would otherwise have to hard-code and keep in sync.
        expect(third.json()).toMatchObject({
          error: 'upgrade_required',
          requiredPlan: 'PAID',
          limit: 2,
        });
      });

      it('does not cap a PAID user', async () => {
        const email = 'stack-cap-paid@example.com';
        const cookie = await cookieFor(enforcing, email);
        await prisma.user.update({ where: { email }, data: { plan: 'PAID' } });
        for (const title of ['first', 'second', 'third']) {
          const res = await enforcing.inject({
            method: 'POST',
            url: '/stacks',
            payload: { title },
            headers: { cookie },
          });
          expect(res.statusCode).toBe(201);
        }
      });

      // Referral credit grants effective PAID, and the cap reads the effective
      // plan for the same reason `requirePlan` does.
      it('lifts the cap for an open referral credit window', async () => {
        const email = 'stack-cap-credit@example.com';
        const cookie = await cookieFor(enforcing, email);
        await prisma.user.update({
          where: { email },
          data: { paidUntil: new Date(Date.now() + 86_400_000) },
        });
        // One past `FREE_STACK_LIMIT`, so the credit is what's carrying this.
        for (const title of ['first', 'second', 'third']) {
          const res = await enforcing.inject({
            method: 'POST',
            url: '/stacks',
            payload: { title },
            headers: { cookie },
          });
          expect(res.statusCode).toBe(201);
        }
      });
    });

    // The Free tier sells a "Spend overview", and `costPerReadCents` on this
    // response is already `null`-means-"not enough reads yet". Redacting it for
    // Free users would overload that null and tell a heavy reader something
    // false, so cost-per-read is gated in the UI instead. Locking this route
    // would also take the whole Money space away from Free accounts.
    it('leaves GET /subscriptions open — it backs a Free-tier feature', async () => {
      const cookie = await cookieFor(enforcing, 'spend-overview@example.com');
      const res = await enforcing.inject({
        method: 'GET',
        url: '/subscriptions',
        headers: { cookie },
      });
      expect(res.statusCode).toBe(200);
    });

    // A swap dialog that opened before a plan changed must be able to finish.
    it('leaves POST /alternatives/outcome open so an open dialog cannot half-fail', async () => {
      const cookie = await cookieFor(enforcing, 'swap-outcome@example.com');
      const res = await enforcing.inject({
        method: 'POST',
        url: '/alternatives/outcome',
        payload: {},
        headers: { cookie },
      });
      expect(res.statusCode).not.toBe(403);
    });

    // The email one-click unsubscribe path is an RFC 8058 compliance surface.
    // It is reached from a link in a sent newsletter, by a recipient who may
    // have no account at all — paywalling it would be indefensible, so this
    // asserts it can never acquire a plan guard by copy-paste.
    it('never gates the public email unsubscribe link', async () => {
      const res = await enforcing.inject({ method: 'GET', url: '/unsubscribe?token=nonsense' });
      expect(res.statusCode).not.toBe(403);
      expect(res.statusCode).not.toBe(401);
    });

    // A shared stack link has to open for whoever it was sent to. Gating it
    // would 403 every link already in the wild.
    it('never gates reading a shared stack by token', async () => {
      const res = await enforcing.inject({ method: 'GET', url: '/stack/nonexistent-token' });
      expect(res.statusCode).not.toBe(403);
      expect(res.statusCode).not.toBe(401);
    });

    // Publishing is Pro; unpublishing is not. A user whose Pro lapsed must be
    // able to take a public stack back down.
    it('lets a FREE user unpublish but not publish a stack', async () => {
      const cookie = await cookieFor(enforcing, 'stack-visibility@example.com');
      const created = await enforcing.inject({
        method: 'POST',
        url: '/stacks',
        payload: { title: 'mine' },
        headers: { cookie },
      });
      const { id } = created.json() as { id: string };

      const publish = await enforcing.inject({
        method: 'PATCH',
        url: `/stacks/${id}`,
        payload: { visibility: 'PUBLIC' },
        headers: { cookie },
      });
      expect(publish.statusCode).toBe(403);

      const unpublish = await enforcing.inject({
        method: 'PATCH',
        url: `/stacks/${id}`,
        payload: { visibility: 'PRIVATE' },
        headers: { cookie },
      });
      expect(unpublish.statusCode).not.toBe(403);

      // Renaming your own stack was never Pro.
      const rename = await enforcing.inject({
        method: 'PATCH',
        url: `/stacks/${id}`,
        payload: { title: 'renamed' },
        headers: { cookie },
      });
      expect(rename.statusCode).not.toBe(403);
    });
  });
});
