import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  askScopeKey,
  forgetActiveAsk,
  readActiveAsk,
  writeActiveAsk,
} from '../src/lib/ask/active-conversation';

const KEY = 'nevarro:ask:active:v1';

describe('ask active-conversation pointer', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it('scopes a conversation to its corpus, and pins a this_issue chat to its edition', () => {
    expect(askScopeKey('library')).toBe('library');
    expect(askScopeKey('discover')).toBe('discover');
    expect(askScopeKey('this_issue', 'i1')).toBe('this_issue:i1');
    // Two editions are two conversations, not one.
    expect(askScopeKey('this_issue', 'i2')).not.toBe(askScopeKey('this_issue', 'i1'));
    // A this_issue chat with nothing bound still has a stable key.
    expect(askScopeKey('this_issue', null)).toBe('this_issue');
  });

  it('round-trips a pointer per scope without disturbing its neighbours', () => {
    writeActiveAsk('u1', 'library', 'c-lib');
    writeActiveAsk('u1', 'discover', 'c-disc');

    expect(readActiveAsk('u1', 'library')).toBe('c-lib');
    expect(readActiveAsk('u1', 'discover')).toBe('c-disc');
    expect(readActiveAsk('u1', 'this_issue:i1')).toBeNull();

    // Null forgets one scope and leaves the rest alone — this is "New chat".
    writeActiveAsk('u1', 'library', null);
    expect(readActiveAsk('u1', 'library')).toBeNull();
    expect(readActiveAsk('u1', 'discover')).toBe('c-disc');
  });

  it('never hands one account the previous account’s conversation', () => {
    writeActiveAsk('u1', 'library', 'c-lib');
    expect(readActiveAsk('u2', 'library')).toBeNull();

    // u2 writing takes the blob over; u1 gets nothing back rather than u2's chat.
    writeActiveAsk('u2', 'library', 'c-other');
    expect(readActiveAsk('u2', 'library')).toBe('c-other');
    expect(readActiveAsk('u1', 'library')).toBeNull();
  });

  it('forgets a deleted conversation from every scope pointing at it', () => {
    writeActiveAsk('u1', 'library', 'c-shared');
    writeActiveAsk('u1', 'this_issue:i1', 'c-shared');
    writeActiveAsk('u1', 'discover', 'c-keep');

    forgetActiveAsk('u1', 'c-shared');

    expect(readActiveAsk('u1', 'library')).toBeNull();
    expect(readActiveAsk('u1', 'this_issue:i1')).toBeNull();
    expect(readActiveAsk('u1', 'discover')).toBe('c-keep');
  });

  it('fails closed when storage is blocked or corrupt', () => {
    localStorage.setItem(KEY, 'not json{');
    expect(readActiveAsk('u1', 'library')).toBeNull();

    localStorage.setItem(KEY, JSON.stringify({ userId: 'u1', byScope: null }));
    expect(readActiveAsk('u1', 'library')).toBeNull();

    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(readActiveAsk('u1', 'library')).toBeNull();
    // A write that can't read or store must not throw into the render path.
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(() => writeActiveAsk('u1', 'library', 'c1')).not.toThrow();
    expect(() => forgetActiveAsk('u1', 'c1')).not.toThrow();
  });

  it('ignores a signed-out caller rather than writing an empty-keyed blob', () => {
    writeActiveAsk('', 'library', 'c1');
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(readActiveAsk('', 'library')).toBeNull();
  });
});
