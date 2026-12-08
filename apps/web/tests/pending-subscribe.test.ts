import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearPendingSubscribe,
  readPendingSubscribe,
  storePendingSubscribe,
} from '../src/lib/discover/pending-subscribe';

const INTENT = {
  id: 'thediff.co',
  name: 'The Diff',
  domain: 'thediff.co',
  signupUrl: 'https://thediff.co/',
  category: 'finance',
};

describe('pending-subscribe', () => {
  beforeEach(() => {
    sessionStorage.clear();
  });

  it('round-trips an intent', () => {
    storePendingSubscribe(INTENT);
    expect(readPendingSubscribe()).toEqual(INTENT);
  });

  it('returns null when nothing is stored', () => {
    expect(readPendingSubscribe()).toBeNull();
  });

  it('clear removes the intent', () => {
    storePendingSubscribe(INTENT);
    clearPendingSubscribe();
    expect(readPendingSubscribe()).toBeNull();
  });

  it('tolerates garbage in storage', () => {
    sessionStorage.setItem('nevarro:pending-subscribe', 'not json');
    expect(readPendingSubscribe()).toBeNull();
    sessionStorage.setItem('nevarro:pending-subscribe', JSON.stringify({ id: 42 }));
    expect(readPendingSubscribe()).toBeNull();
    sessionStorage.setItem('nevarro:pending-subscribe', JSON.stringify({ id: 'x', name: '' }));
    expect(readPendingSubscribe()).toBeNull();
  });

  it('normalises a missing category to null', () => {
    storePendingSubscribe({ ...INTENT, category: null });
    expect(readPendingSubscribe()?.category).toBeNull();
  });
});
