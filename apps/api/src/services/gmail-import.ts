/**
 * Gmail import — find the newsletters a user already subscribes to in Gmail and
 * set them up in Nevarro (sender + subscription) so future issues route in.
 *
 * The detection + parsing are pure and unit-tested; the actual Gmail fetch +
 * OAuth live behind config (see gmail-client + the /auth/gmail routes). We do
 * NOT touch the user's Gmail (no delete/modify) — "moving" means creating the
 * subscription in Nevarro; clearing the mailbox is a separate, opt-in step.
 */
import type { PrismaClient } from '@prisma/client';

export interface GmailMessageHeaders {
  /** Header name (lowercased) → value. */
  [name: string]: string;
}

export interface GmailMessage {
  headers: GmailMessageHeaders;
}

export interface ParsedSender {
  fromEmail: string;
  fromName: string;
  domain: string;
}

/** Parse a `From:` header into name + email + domain. */
export function parseFromHeader(from: string): ParsedSender | null {
  const raw = (from ?? '').trim();
  if (!raw) return null;

  // Prefer the angle-bracket form ("Name" <email>); otherwise treat the whole
  // value as a bare address.
  const angle = /<([^<>]+)>/.exec(raw);
  const email = (angle?.[1] ?? raw).trim().toLowerCase();
  if (!email.includes('@')) return null;
  const domain = email.split('@')[1] ?? '';
  if (!domain) return null;

  const rawName = angle ? raw.slice(0, angle.index).trim().replace(/^"|"$/g, '').trim() : '';
  const fromName = rawName || email.split('@')[0] || email;
  return { fromEmail: email, fromName, domain };
}

/**
 * A message is a newsletter when it carries bulk/list mail headers — the same
 * signals real clients use: List-Unsubscribe, List-Id/List-Post, or a bulk
 * Precedence. Personal mail has none of these.
 */
export function isNewsletterHeaders(headers: GmailMessageHeaders): boolean {
  const has = (name: string) => Boolean(headers[name]?.trim());
  if (has('list-unsubscribe') || has('list-id') || has('list-post')) return true;
  const precedence = (headers.precedence ?? '').toLowerCase();
  return precedence === 'bulk' || precedence === 'list';
}

/**
 * Reduce a batch of Gmail messages to the distinct newsletter senders, with how
 * many messages each accounts for (so the UI can show "12 from Stratechery").
 */
export function summarizeNewsletterSenders(
  messages: GmailMessage[],
): (ParsedSender & { messageCount: number })[] {
  const byEmail = new Map<string, ParsedSender & { messageCount: number }>();
  for (const message of messages) {
    if (!isNewsletterHeaders(message.headers)) continue;
    const sender = parseFromHeader(message.headers.from ?? '');
    if (!sender) continue;
    const existing = byEmail.get(sender.fromEmail);
    if (existing) {
      existing.messageCount += 1;
    } else {
      byEmail.set(sender.fromEmail, { ...sender, messageCount: 1 });
    }
  }
  return [...byEmail.values()].sort((a, b) => b.messageCount - a.messageCount);
}

export interface ImportDeps {
  prisma: PrismaClient;
}

export interface ImportResult {
  /** Newsletters newly subscribed for this user. */
  imported: number;
  /** Newsletters detected but the user was already subscribed to. */
  alreadySubscribed: number;
}

/**
 * Upsert each detected sender and the user's subscription to it. Idempotent:
 * re-running only counts newly-created subscriptions in `imported`.
 */
export async function importNewsletterSenders(
  deps: ImportDeps,
  userId: string,
  senders: ParsedSender[],
): Promise<ImportResult> {
  const { prisma } = deps;
  let imported = 0;
  let alreadySubscribed = 0;

  for (const sender of senders) {
    const dbSender = await prisma.newsletterSender.upsert({
      where: { fromEmail: sender.fromEmail },
      create: { fromEmail: sender.fromEmail, fromName: sender.fromName, domain: sender.domain },
      update: { lastSeenAt: new Date() },
    });

    const existing = await prisma.subscription.findUnique({
      where: { userId_senderId: { userId, senderId: dbSender.id } },
    });
    if (existing) {
      alreadySubscribed += 1;
      continue;
    }
    await prisma.subscription.create({ data: { userId, senderId: dbSender.id } });
    imported += 1;
  }

  return { imported, alreadySubscribed };
}
