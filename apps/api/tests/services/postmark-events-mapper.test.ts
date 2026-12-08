import { describe, expect, it } from 'vitest';
import { PostmarkEventPayload, mapPostmarkEvent } from '../../src/schemas/postmark-events.js';

function map(raw: unknown) {
  return mapPostmarkEvent(PostmarkEventPayload.parse(raw));
}

describe('mapPostmarkEvent', () => {
  it('maps a delivery (no suppression)', () => {
    expect(
      map({
        RecordType: 'Delivery',
        Recipient: 'a@b.com',
        MessageID: 'm1',
        DeliveredAt: '2026-06-05T10:00:00Z',
      }),
    ).toMatchObject({ type: 'DELIVERY', recipient: 'a@b.com', messageId: 'm1', suppression: null });
  });

  it('suppresses on a hard bounce', () => {
    const e = map({ RecordType: 'Bounce', Email: 'a@b.com', Type: 'HardBounce', TypeCode: 1 });
    expect(e?.type).toBe('BOUNCE');
    expect(e?.suppression).toEqual({ reason: 'HARD_BOUNCE' });
  });

  it('does not suppress on a soft bounce', () => {
    const e = map({ RecordType: 'Bounce', Email: 'a@b.com', Type: 'SoftBounce', TypeCode: 4096 });
    expect(e?.suppression).toBeNull();
  });

  it('suppresses on a spam complaint', () => {
    expect(map({ RecordType: 'SpamComplaint', Email: 'a@b.com' })?.suppression).toEqual({
      reason: 'SPAM_COMPLAINT',
    });
  });

  it('maps open and click without suppression', () => {
    expect(map({ RecordType: 'Open', Recipient: 'a@b.com' })?.type).toBe('OPEN');
    expect(map({ RecordType: 'Click', Recipient: 'a@b.com' })?.type).toBe('CLICK');
  });

  it('honors SuppressSending on a subscription change', () => {
    expect(
      map({ RecordType: 'SubscriptionChange', Recipient: 'a@b.com', SuppressSending: true })
        ?.suppression,
    ).toEqual({ reason: 'UNSUBSCRIBE' });
    expect(
      map({ RecordType: 'SubscriptionChange', Recipient: 'a@b.com', SuppressSending: false })
        ?.suppression,
    ).toBeNull();
  });

  it('returns null for an unknown record type or a missing recipient', () => {
    expect(map({ RecordType: 'Bogus', Recipient: 'a@b.com' })).toBeNull();
    expect(map({ RecordType: 'Delivery' })).toBeNull();
  });
});
