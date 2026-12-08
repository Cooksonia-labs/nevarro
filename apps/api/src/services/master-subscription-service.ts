import type { PrismaClient } from '@prisma/client';
import type { MasterSenderItem } from '../schemas/master-subscription.js';

export interface MasterSubscriptionDependencies {
  prisma: PrismaClient;
}

function domainOf(email: string): string {
  const at = email.lastIndexOf('@');
  return at === -1 ? email : email.slice(at + 1);
}

/**
 * Register (or refresh) a carried sender and record the master-address
 * subscription with its sentinel name. Idempotent: keyed by fromEmail for the
 * sender and by senderId for the one-per-sender master subscription, so calling
 * it twice updates rather than duplicates.
 */
export async function registerMasterSender(
  deps: MasterSubscriptionDependencies,
  input: {
    fromEmail: string;
    fromName: string;
    domain?: string;
    sentinelFirstName: string;
    sentinelLastName?: string;
  },
): Promise<{ senderId: string; masterSubscriptionId: string }> {
  const domain = input.domain ?? domainOf(input.fromEmail);
  const lastName = input.sentinelLastName ?? null;

  const sender = await deps.prisma.newsletterSender.upsert({
    where: { fromEmail: input.fromEmail },
    update: { fromName: input.fromName, domain },
    create: { fromEmail: input.fromEmail, fromName: input.fromName, domain },
    select: { id: true },
  });

  const master = await deps.prisma.masterSubscription.upsert({
    where: { senderId: sender.id },
    update: {
      sentinelFirstName: input.sentinelFirstName,
      sentinelLastName: lastName,
      status: 'ACTIVE',
    },
    create: {
      senderId: sender.id,
      sentinelFirstName: input.sentinelFirstName,
      sentinelLastName: lastName,
    },
    select: { id: true },
  });

  return { senderId: sender.id, masterSubscriptionId: master.id };
}

/** Admin: every sender the master address is subscribed to, newest first. */
export async function listMasterSenders(
  deps: MasterSubscriptionDependencies,
): Promise<MasterSenderItem[]> {
  const rows = await deps.prisma.masterSubscription.findMany({
    orderBy: { subscribedAt: 'desc' },
    select: {
      senderId: true,
      sentinelFirstName: true,
      sentinelLastName: true,
      status: true,
      subscribedAt: true,
      sender: { select: { fromEmail: true, fromName: true } },
    },
  });
  return rows.map((r) => ({
    senderId: r.senderId,
    fromEmail: r.sender.fromEmail,
    fromName: r.sender.fromName,
    sentinelFirstName: r.sentinelFirstName,
    sentinelLastName: r.sentinelLastName,
    status: r.status,
    subscribedAt: r.subscribedAt.toISOString(),
  }));
}
