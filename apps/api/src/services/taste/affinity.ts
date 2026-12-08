import { UserIssueEventType } from '@prisma/client';
import { weightForEvent } from '../recommendations/cf-engine.js';

/**
 * Realtime "taste" layer for the inbox agent. Aggregates a user's recent
 * reading events into per-sender / per-category affinity, reusing the CF
 * engine's `weightForEvent` so the signal weighting matches the nightly
 * recommendation model (OPENED < READ < SAVED < SHARED; a short READ
 * degrades to OPENED). Negative intent (archive / snooze / unsubscribe) is
 * tracked separately so the scorer can dampen senders you keep dismissing.
 */
export interface AffinityEvent {
  senderId: string;
  category: string | null;
  eventType: UserIssueEventType;
  readingSeconds: number | null;
}

export interface Affinity {
  bySender: Map<string, number>;
  byCategory: Map<string, number>;
  negativeSenderWeight: Map<string, number>;
}

const NEGATIVE_WEIGHT: Partial<Record<UserIssueEventType, number>> = {
  [UserIssueEventType.ARCHIVED]: 1,
  [UserIssueEventType.SNOOZED]: 0.5,
  [UserIssueEventType.UNSUBSCRIBED]: 4,
};

export function buildAffinity(events: AffinityEvent[]): Affinity {
  const bySender = new Map<string, number>();
  const byCategory = new Map<string, number>();
  const negativeSenderWeight = new Map<string, number>();

  for (const event of events) {
    const weight = weightForEvent(event.eventType, event.readingSeconds);
    if (weight > 0) {
      bySender.set(event.senderId, (bySender.get(event.senderId) ?? 0) + weight);
      if (event.category) {
        byCategory.set(event.category, (byCategory.get(event.category) ?? 0) + weight);
      }
    }
    const negative = NEGATIVE_WEIGHT[event.eventType];
    if (negative) {
      negativeSenderWeight.set(
        event.senderId,
        (negativeSenderWeight.get(event.senderId) ?? 0) + negative,
      );
    }
  }

  return { bySender, byCategory, negativeSenderWeight };
}

/** Apply explicit up/down feedback as a bounded nudge to sender affinity. */
export function applyFeedback(
  affinity: Affinity,
  feedback: Array<{ senderId: string; verdict: 'up' | 'down' }>,
): Affinity {
  const UP = 4;
  const DOWN = 3;
  for (const f of feedback) {
    if (f.verdict === 'up') {
      affinity.bySender.set(f.senderId, (affinity.bySender.get(f.senderId) ?? 0) + UP);
    } else {
      affinity.negativeSenderWeight.set(
        f.senderId,
        (affinity.negativeSenderWeight.get(f.senderId) ?? 0) + DOWN,
      );
    }
  }
  return affinity;
}
