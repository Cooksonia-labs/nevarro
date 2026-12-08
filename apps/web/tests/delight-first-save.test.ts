import { describe, expect, it } from 'vitest';
import { isFirstSaveToday, markSavedToday } from '../src/lib/delight/first-save';

describe('first save of the day', () => {
  it('is true before any save has happened today', () => {
    expect(isFirstSaveToday(new Date('2026-05-31T10:00:00'))).toBe(true);
  });

  it('is false once a save is recorded the same day', () => {
    markSavedToday(new Date('2026-05-31T10:00:00'));
    expect(isFirstSaveToday(new Date('2026-05-31T23:59:00'))).toBe(false);
  });

  it('resets on the next calendar day', () => {
    markSavedToday(new Date('2026-05-31T10:00:00'));
    expect(isFirstSaveToday(new Date('2026-06-01T00:01:00'))).toBe(true);
  });
});
