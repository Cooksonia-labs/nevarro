import { describe, expect, it, vi } from 'vitest';
import type { Config } from '../src/config.js';
import {
  deleteSubscription,
  getVapid,
  isAllowedPushEndpoint,
  isWebPushConfigured,
  notifyUserOfNewIssue,
  sendToUser,
} from '../src/services/web-push-service.js';

// A real (throwaway) P-256 VAPID keypair so the jose signing path runs for real.
const VAPID_PUBLIC =
  'BES_c1RAkQqiSeoZLHWIWP-D-grzpJnBIlvNtrSXvPjlN_db0O5Y0Z2uipAYaIcxR-fwGrG8db45uxZ15XkS92g';
const VAPID_PRIVATE = 'RKSQtmtzP5aRdJLaGrPfsi8Q28miYxz6c9FTIPBxt-g';

function configWith(vapid: boolean): Config {
  return {
    VAPID_PUBLIC_KEY: vapid ? VAPID_PUBLIC : undefined,
    VAPID_PRIVATE_KEY: vapid ? VAPID_PRIVATE : undefined,
    VAPID_SUBJECT: 'mailto:test@nevarroapp.com',
  } as unknown as Config;
}

function mockPrisma(opts: { pref?: boolean; endpoints?: string[] }) {
  const deleted: string[] = [];
  const prisma = {
    userNotificationPreference: {
      findUnique: vi
        .fn()
        .mockResolvedValue(opts.pref === undefined ? null : { notifyOnNewIssues: opts.pref }),
    },
    webPushSubscription: {
      findMany: vi.fn().mockResolvedValue((opts.endpoints ?? []).map((endpoint) => ({ endpoint }))),
      deleteMany: vi.fn().mockImplementation(({ where }: { where: { endpoint: string } }) => {
        deleted.push(where.endpoint);
        return Promise.resolve({ count: 1 });
      }),
    },
  } as any;
  return { prisma, deleted };
}

describe('web-push-service', () => {
  it('is configured only when both keys are set', () => {
    expect(isWebPushConfigured(configWith(false))).toBe(false);
    expect(getVapid(configWith(false))).toBeNull();
    expect(isWebPushConfigured(configWith(true))).toBe(true);
    expect(getVapid(configWith(true))?.publicKey).toBe(VAPID_PUBLIC);
  });

  it('sendToUser no-ops (and never calls fetch) without VAPID', async () => {
    const { prisma } = mockPrisma({ endpoints: ['https://fcm.googleapis.com/x'] });
    const fetchImpl = vi.fn();
    const sent = await sendToUser({ prisma, config: configWith(false) }, 'u1', fetchImpl as never);
    expect(sent).toBe(0);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('sends a VAPID-authenticated POST to each subscription', async () => {
    const { prisma } = mockPrisma({ endpoints: ['https://fcm.googleapis.com/abc'] });
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, status: 201 });
    const sent = await sendToUser({ prisma, config: configWith(true) }, 'u1', fetchImpl as never);

    expect(sent).toBe(1);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://fcm.googleapis.com/abc');
    expect(init.method).toBe('POST');
    expect(String((init.headers as Record<string, string>).Authorization)).toMatch(
      /^vapid t=.+, k=BES_/,
    );
  });

  it('prunes a subscription the push service reports as gone (410)', async () => {
    const { prisma, deleted } = mockPrisma({ endpoints: ['https://fcm.googleapis.com/gone'] });
    const fetchImpl = vi.fn().mockResolvedValue({ ok: false, status: 410 });
    const sent = await sendToUser({ prisma, config: configWith(true) }, 'u1', fetchImpl as never);

    expect(sent).toBe(0);
    expect(deleted).toContain('https://fcm.googleapis.com/gone');
  });

  it('notifyUserOfNewIssue only sends when the user opted in', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, status: 201 });

    const off = mockPrisma({ pref: false, endpoints: ['https://fcm.googleapis.com/x'] });
    await notifyUserOfNewIssue(
      { prisma: off.prisma, config: configWith(true) },
      'u1',
      fetchImpl as never,
    );
    expect(fetchImpl).not.toHaveBeenCalled();

    const on = mockPrisma({ pref: true, endpoints: ['https://fcm.googleapis.com/x'] });
    await notifyUserOfNewIssue(
      { prisma: on.prisma, config: configWith(true) },
      'u1',
      fetchImpl as never,
    );
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('allows only known push-service hosts over https (SSRF guard)', () => {
    expect(isAllowedPushEndpoint('https://fcm.googleapis.com/fcm/send/abc')).toBe(true);
    expect(isAllowedPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/x')).toBe(
      true,
    );
    expect(isAllowedPushEndpoint('https://web.push.apple.com/x')).toBe(true);
    // rejected: wrong scheme, internal targets, look-alike host, junk
    expect(isAllowedPushEndpoint('http://fcm.googleapis.com/x')).toBe(false);
    expect(isAllowedPushEndpoint('https://169.254.169.254/latest/meta-data')).toBe(false);
    expect(isAllowedPushEndpoint('https://localhost:3000/internal')).toBe(false);
    expect(isAllowedPushEndpoint('https://fcm.googleapis.com.evil.com/x')).toBe(false);
    expect(isAllowedPushEndpoint('not a url')).toBe(false);
  });

  it('sendToUser never POSTs to a non-allowlisted endpoint', async () => {
    const { prisma } = mockPrisma({ endpoints: ['https://169.254.169.254/x'] });
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, status: 201 });
    const sent = await sendToUser({ prisma, config: configWith(true) }, 'u1', fetchImpl as never);
    expect(sent).toBe(0);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('deleteSubscription scopes the delete to the user (no IDOR)', async () => {
    const { prisma } = mockPrisma({});
    await deleteSubscription(
      { prisma, config: configWith(true) },
      'u1',
      'https://fcm.googleapis.com/x',
    );
    expect(prisma.webPushSubscription.deleteMany).toHaveBeenCalledWith({
      where: { endpoint: 'https://fcm.googleapis.com/x', userId: 'u1' },
    });
  });
});
