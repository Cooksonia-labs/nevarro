import { z } from 'zod';
import type { EmailEventType, EmailSuppressionReason } from '@prisma/client';

/**
 * Postmark posts one event per request to the outbound webhook, discriminated
 * by `RecordType`. Fields vary per type, so this is intentionally permissive
 * (`.passthrough()`); `mapPostmarkEvent` does the type-specific extraction.
 */
export const PostmarkEventPayload = z
  .object({
    RecordType: z.string().min(1),
    MessageID: z.string().optional(),
    // Delivery / Open / Click / SubscriptionChange carry `Recipient`;
    // Bounce / SpamComplaint carry `Email`.
    Recipient: z.string().optional(),
    Email: z.string().optional(),
    // Bounce classification.
    Type: z.string().optional(),
    TypeCode: z.number().optional(),
    Description: z.string().optional(),
    Details: z.string().optional(),
    // Timestamps, per record type.
    DeliveredAt: z.string().optional(),
    BouncedAt: z.string().optional(),
    ReceivedAt: z.string().optional(),
    ChangedAt: z.string().optional(),
    // SubscriptionChange: true => unsubscribed/suppressed.
    SuppressSending: z.boolean().optional(),
  })
  .passthrough();

export type PostmarkEventPayload = z.infer<typeof PostmarkEventPayload>;

export interface MappedEmailEvent {
  type: EmailEventType;
  recipient: string;
  messageId: string | null;
  occurredAt: Date;
  /** Non-null when this event should add the recipient to the do-not-send list. */
  suppression: { reason: EmailSuppressionReason } | null;
}

function firstValidDate(candidates: Array<string | undefined>): Date | null {
  for (const value of candidates) {
    if (value && !Number.isNaN(Date.parse(value))) return new Date(value);
  }
  return null;
}

/**
 * Pure translation from a parsed Postmark event to our domain row. Returns
 * `null` for events we don't track or that lack a recipient. Hard bounces and
 * spam complaints flag suppression; soft/transient bounces do not.
 */
export function mapPostmarkEvent(payload: PostmarkEventPayload): MappedEmailEvent | null {
  const recipient = (payload.Recipient ?? payload.Email)?.trim();
  if (!recipient) return null;

  const messageId = payload.MessageID ?? null;
  const occurredAt =
    firstValidDate([
      payload.DeliveredAt,
      payload.BouncedAt,
      payload.ReceivedAt,
      payload.ChangedAt,
    ]) ?? new Date();

  const base = { recipient, messageId, occurredAt };

  switch (payload.RecordType) {
    case 'Delivery':
      return { ...base, type: 'DELIVERY', suppression: null };
    case 'Bounce': {
      const hard = payload.Type === 'HardBounce' || payload.TypeCode === 1;
      return { ...base, type: 'BOUNCE', suppression: hard ? { reason: 'HARD_BOUNCE' } : null };
    }
    case 'SpamComplaint':
      return { ...base, type: 'SPAM_COMPLAINT', suppression: { reason: 'SPAM_COMPLAINT' } };
    case 'Open':
      return { ...base, type: 'OPEN', suppression: null };
    case 'Click':
      return { ...base, type: 'CLICK', suppression: null };
    case 'SubscriptionChange':
      return {
        ...base,
        type: 'SUBSCRIPTION_CHANGE',
        suppression: payload.SuppressSending === true ? { reason: 'UNSUBSCRIBE' } : null,
      };
    default:
      return null;
  }
}
