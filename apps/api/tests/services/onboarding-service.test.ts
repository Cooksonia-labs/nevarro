import { describe, expect, it, vi } from 'vitest';
import {
  countIssuesSince,
  ensureWelcomeIssue,
  ONBOARDING_COMPLETE_STEP,
  setOnboardingStep,
} from '../../src/services/onboarding-service.js';

// In-memory shim that mirrors only the Prisma calls the service makes.
function fakePrisma() {
  const senders = new Map<string, { id: string; fromEmail: string }>();
  const subs = new Map<string, { userId: string; senderId: string }>();
  const issues: Array<{
    id: string;
    senderId: string;
    htmlStorageKey: string;
    receivedAt: Date;
  }> = [];
  let nextId = 1;
  const id = () => `id-${nextId++}`;
  const users = new Map<string, { id: string; onboardingStep: number }>();

  return {
    _state: { senders, subs, issues, users },
    user: {
      update: async (args: {
        where: { id: string };
        data: { onboardingStep: number };
        select?: unknown;
      }) => {
        const u = users.get(args.where.id) ?? { id: args.where.id, onboardingStep: 0 };
        u.onboardingStep = args.data.onboardingStep;
        users.set(u.id, u);
        return { onboardingStep: u.onboardingStep };
      },
    },
    newsletterSender: {
      upsert: async (args: {
        where: { fromEmail: string };
        update: object;
        create: { fromEmail: string; fromName: string; domain: string };
        select?: unknown;
      }) => {
        const existing = senders.get(args.where.fromEmail);
        if (existing) return { id: existing.id };
        const row = { id: id(), fromEmail: args.create.fromEmail };
        senders.set(row.fromEmail, row);
        return { id: row.id };
      },
    },
    subscription: {
      upsert: async (args: {
        where: { userId_senderId: { userId: string; senderId: string } };
        update: object;
        create: { userId: string; senderId: string };
      }) => {
        const key = `${args.where.userId_senderId.userId}::${args.where.userId_senderId.senderId}`;
        if (!subs.has(key)) subs.set(key, args.create);
        return {};
      },
    },
    newsletterIssue: {
      findFirst: async (args: {
        where: { senderId: string; htmlStorageKey: string };
        select?: unknown;
      }) => {
        return (
          issues.find(
            (i) =>
              i.senderId === args.where.senderId && i.htmlStorageKey === args.where.htmlStorageKey,
          ) ?? null
        );
      },
      create: async (args: {
        data: { senderId: string; htmlStorageKey: string; receivedAt: Date };
        select?: unknown;
      }) => {
        const row = {
          id: id(),
          senderId: args.data.senderId,
          htmlStorageKey: args.data.htmlStorageKey,
          receivedAt: args.data.receivedAt,
        };
        issues.push(row);
        return { id: row.id };
      },
      count: async (args: {
        where: {
          receivedAt: { gte: Date };
          sender: { subscriptions: { some: { userId: string } } };
        };
      }) => {
        const userId = args.where.sender.subscriptions.some.userId;
        const since = args.where.receivedAt.gte;
        const subscribedSenderIds = new Set(
          Array.from(subs.values())
            .filter((s) => s.userId === userId)
            .map((s) => s.senderId),
        );
        return issues.filter((i) => subscribedSenderIds.has(i.senderId) && i.receivedAt >= since)
          .length;
      },
    },
  } as unknown as Parameters<typeof ensureWelcomeIssue>[0]['prisma'] & {
    _state: { issues: typeof issues; users: typeof users };
  };
}

const NOW = new Date('2026-06-01T12:00:00Z');

function fakeSigner() {
  const objects = new Map<string, string>();
  return {
    objects,
    signGet: vi.fn(async (key: string) => ({ url: `https://storage.test/${key}`, expiresAt: NOW })),
    putObject: vi.fn(async (key: string, body: string | Buffer) => {
      objects.set(key, body.toString());
    }),
    getObject: vi.fn(async (key: string) => {
      const body = objects.get(key);
      if (body === undefined) throw new Error(`no object at ${key}`);
      return body;
    }),
  };
}

describe('onboarding-service', () => {
  it('clamps onboardingStep to [0, ONBOARDING_COMPLETE_STEP]', async () => {
    const prisma = fakePrisma();
    const signer = fakeSigner();
    await expect(setOnboardingStep({ prisma, signer, now: () => NOW }, 'u1', -5)).resolves.toEqual({
      onboardingStep: 0,
    });
    await expect(setOnboardingStep({ prisma, signer, now: () => NOW }, 'u1', 99)).resolves.toEqual({
      onboardingStep: ONBOARDING_COMPLETE_STEP,
    });
  });

  it('seeds a welcome issue when the step crosses the final threshold', async () => {
    const prisma = fakePrisma();
    const signer = fakeSigner();
    await setOnboardingStep({ prisma, signer, now: () => NOW }, 'u1', ONBOARDING_COMPLETE_STEP);
    expect(prisma._state.issues).toHaveLength(1);
    expect(prisma._state.issues[0]!.senderId).toBeDefined();
  });

  it('does not seed a welcome issue before the final step', async () => {
    const prisma = fakePrisma();
    const signer = fakeSigner();
    await setOnboardingStep({ prisma, signer, now: () => NOW }, 'u1', 1);
    expect(prisma._state.issues).toHaveLength(0);
  });

  it('uploads the welcome body before creating the issue row', async () => {
    const prisma = fakePrisma();
    const signer = fakeSigner();
    await ensureWelcomeIssue({ prisma, signer, now: () => NOW }, 'u1');
    expect(signer.putObject).toHaveBeenCalledTimes(1);
    expect(signer.objects.get('welcome/u1.html')).toContain('Welcome to Nevarro');
    expect(prisma._state.issues[0]!.htmlStorageKey).toBe('welcome/u1.html');
  });

  it('does not create an issue row when the body upload fails', async () => {
    const prisma = fakePrisma();
    const signer = fakeSigner();
    signer.putObject.mockRejectedValueOnce(new Error('storage down'));
    await expect(ensureWelcomeIssue({ prisma, signer, now: () => NOW }, 'u1')).rejects.toThrow(
      'storage down',
    );
    expect(prisma._state.issues).toHaveLength(0);
  });

  it('does not seed at all without a signer (no stranded body pointer)', async () => {
    const prisma = fakePrisma();
    await expect(ensureWelcomeIssue({ prisma, now: () => NOW }, 'u1')).rejects.toThrow(
      /no storage signer/,
    );
    expect(prisma._state.issues).toHaveLength(0);
    // setOnboardingStep swallows it — the step bump still succeeds.
    await expect(
      setOnboardingStep({ prisma, now: () => NOW }, 'u1', ONBOARDING_COMPLETE_STEP),
    ).resolves.toEqual({ onboardingStep: ONBOARDING_COMPLETE_STEP });
  });

  it('ensureWelcomeIssue is idempotent for the same user', async () => {
    const prisma = fakePrisma();
    const signer = fakeSigner();
    const first = await ensureWelcomeIssue({ prisma, signer, now: () => NOW }, 'u1');
    const second = await ensureWelcomeIssue({ prisma, signer, now: () => NOW }, 'u1');
    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.issueId).toBe(first.issueId);
    expect(prisma._state.issues).toHaveLength(1);
  });

  it('gives each user their own welcome sender (no cross-user inbox leak)', async () => {
    const prisma = fakePrisma();
    const signer = fakeSigner();
    const a = await ensureWelcomeIssue({ prisma, signer, now: () => NOW }, 'u1');
    const b = await ensureWelcomeIssue({ prisma, signer, now: () => NOW }, 'u2');
    expect(a.issueId).not.toBe(b.issueId);
    expect(prisma._state.issues).toHaveLength(2);
    // Distinct senders: issues hang off senders, so a shared sender would
    // broadcast every user's welcome issue to every subscriber.
    const [ia, ib] = prisma._state.issues;
    expect(ia!.senderId).not.toBe(ib!.senderId);
  });

  it('countIssuesSince counts subscribed-sender issues received after the cutoff', async () => {
    const prisma = fakePrisma();
    const signer = fakeSigner();
    await ensureWelcomeIssue({ prisma, signer, now: () => NOW }, 'u1');
    const future = new Date(NOW.getTime() + 60_000);
    expect(await countIssuesSince({ prisma }, 'u1', new Date(NOW.getTime() - 1))).toBe(1);
    expect(await countIssuesSince({ prisma }, 'u1', future)).toBe(0);
  });

  it('swallows seed failures so the step bump still succeeds', async () => {
    const prisma = fakePrisma();
    const signer = fakeSigner();
    // Sabotage the seed path.
    (
      prisma as unknown as { newsletterSender: { upsert: () => Promise<never> } }
    ).newsletterSender.upsert = vi.fn().mockRejectedValue(new Error('boom'));
    await expect(
      setOnboardingStep({ prisma, signer, now: () => NOW }, 'u1', ONBOARDING_COMPLETE_STEP),
    ).resolves.toEqual({ onboardingStep: ONBOARDING_COMPLETE_STEP });
  });
});
