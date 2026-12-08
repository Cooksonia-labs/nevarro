import { PushPlatform, type PrismaClient } from '@prisma/client';
import type { NotificationPreferenceResponse } from '../schemas/notifications.js';

export interface NotificationsDependencies {
  prisma: PrismaClient;
}

export async function registerPushToken(
  deps: NotificationsDependencies,
  userId: string,
  input: { token: string; platform: 'ios' | 'android' },
): Promise<void> {
  const platform = input.platform === 'ios' ? PushPlatform.IOS : PushPlatform.ANDROID;
  await deps.prisma.pushToken.upsert({
    where: { token: input.token },
    create: { userId, token: input.token, platform },
    update: { userId, platform },
  });
}

export async function unregisterPushToken(
  deps: NotificationsDependencies,
  userId: string,
  token: string,
): Promise<void> {
  await deps.prisma.pushToken.deleteMany({ where: { userId, token } });
}

export async function getNotificationPreference(
  deps: NotificationsDependencies,
  userId: string,
): Promise<NotificationPreferenceResponse> {
  const row = await deps.prisma.userNotificationPreference.findUnique({
    where: { userId },
    select: { notifyOnNewIssues: true },
  });
  return { notifyOnNewIssues: row?.notifyOnNewIssues ?? false };
}

export async function updateNotificationPreference(
  deps: NotificationsDependencies,
  userId: string,
  input: { notifyOnNewIssues: boolean },
): Promise<NotificationPreferenceResponse> {
  const row = await deps.prisma.userNotificationPreference.upsert({
    where: { userId },
    create: { userId, notifyOnNewIssues: input.notifyOnNewIssues },
    update: { notifyOnNewIssues: input.notifyOnNewIssues },
    select: { notifyOnNewIssues: true },
  });
  return { notifyOnNewIssues: row.notifyOnNewIssues };
}

/**
 * Sends an Expo push notification for a new issue to every user who has opted
 * in and has registered tokens. Wired up so that the inbound-email pipeline
 * (which currently only stores raw payloads in Phase 2 step 06) can call it
 * once issues are persisted per user. No-ops gracefully if Expo returns a
 * non-2xx; the caller does not block on push.
 */
export async function notifyNewIssueForSender(
  deps: NotificationsDependencies,
  args: { senderId: string; subject: string; senderName: string; issueId: string },
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const subscribers = await deps.prisma.subscription.findMany({
    where: { senderId: args.senderId, status: 'ACTIVE' },
    select: { userId: true },
  });
  if (subscribers.length === 0) return;

  const userIds = subscribers.map((s) => s.userId);
  const optedIn = await deps.prisma.userNotificationPreference.findMany({
    where: { userId: { in: userIds }, notifyOnNewIssues: true },
    select: { userId: true },
  });
  if (optedIn.length === 0) return;

  const tokens = await deps.prisma.pushToken.findMany({
    where: { userId: { in: optedIn.map((p) => p.userId) } },
    select: { token: true },
  });
  if (tokens.length === 0) return;

  const messages = tokens.map((t) => ({
    to: t.token,
    title: args.senderName || 'New issue',
    body: args.subject,
    data: { issueId: args.issueId },
  }));

  try {
    await fetchImpl('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(messages),
    });
  } catch {
    // best-effort; do not bubble up.
  }
}
