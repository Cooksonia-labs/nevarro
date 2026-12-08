import { describe, expect, it } from 'vitest';
import {
  signUnsubscribeToken,
  verifyUnsubscribeToken,
} from '../../src/services/unsubscribe-token.js';

const SECRET = 'x'.repeat(32);

describe('unsubscribe token', () => {
  it('round-trips a payload', () => {
    const token = signUnsubscribeToken(SECRET, { email: 'a@b.com' });
    expect(verifyUnsubscribeToken(SECRET, token)).toMatchObject({ email: 'a@b.com' });
  });

  it('rejects a tampered payload (signature no longer matches)', () => {
    const token = signUnsubscribeToken(SECRET, { email: 'a@b.com' });
    const sig = token.slice(token.indexOf('.') + 1);
    const forgedData = Buffer.from(JSON.stringify({ email: 'evil@b.com' })).toString('base64url');
    expect(verifyUnsubscribeToken(SECRET, `${forgedData}.${sig}`)).toBeNull();
  });

  it('rejects a token signed with a different secret', () => {
    const token = signUnsubscribeToken(SECRET, { email: 'a@b.com' });
    expect(verifyUnsubscribeToken('y'.repeat(32), token)).toBeNull();
  });

  it('rejects malformed tokens without throwing', () => {
    expect(verifyUnsubscribeToken(SECRET, 'garbage')).toBeNull();
    expect(verifyUnsubscribeToken(SECRET, '')).toBeNull();
    expect(verifyUnsubscribeToken(SECRET, '.')).toBeNull();
    expect(verifyUnsubscribeToken(SECRET, 'abc.')).toBeNull();
  });
});
