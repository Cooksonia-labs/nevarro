import { describe, expect, it } from 'vitest';
import { usernameError } from '../src/lib/username';

describe('usernameError', () => {
  it('accepts valid usernames', () => {
    expect(usernameError('lin')).toBeNull();
    expect(usernameError('jane_reader')).toBeNull();
    expect(usernameError('User123')).toBeNull();
    expect(usernameError('a'.repeat(20))).toBeNull();
  });

  it('calls out spaces specifically, before any other rule', () => {
    expect(usernameError('jane reader')).toMatch(/no spaces/i);
    // Also when the value would fail length rules — the space message wins.
    expect(usernameError('a b')).toMatch(/no spaces/i);
  });

  it('explains length violations', () => {
    expect(usernameError('ab')).toMatch(/at least 3/i);
    expect(usernameError('')).toMatch(/at least 3/i);
    expect(usernameError('a'.repeat(21))).toMatch(/20 characters max/i);
  });

  it('rejects other symbols and accents with a charset message', () => {
    expect(usernameError('jane!')).toMatch(/letters, numbers, and underscores/i);
    expect(usernameError('lindén')).toMatch(/letters, numbers, and underscores/i);
    expect(usernameError('lin-den')).toMatch(/letters, numbers, and underscores/i);
  });
});
