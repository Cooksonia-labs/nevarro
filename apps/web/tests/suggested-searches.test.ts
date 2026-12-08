import { describe, expect, it } from 'vitest';
import {
  LOCALIZED_SUGGESTED_SEARCHES,
  SUGGESTED_SEARCHES,
  resolveSuggestedQuery,
} from '../src/lib/discover/suggested-searches';

describe('suggested searches', () => {
  it('keeps the EN chips identical to the shared discover list', () => {
    expect(LOCALIZED_SUGGESTED_SEARCHES.en.map((c) => c.label)).toEqual(SUGGESTED_SEARCHES);
    for (const chip of LOCALIZED_SUGGESTED_SEARCHES.en) {
      expect(chip.query).toBe(chip.label);
    }
  });

  it('backs every FR chip with a query from the English catalog list', () => {
    expect(LOCALIZED_SUGGESTED_SEARCHES.fr).toHaveLength(SUGGESTED_SEARCHES.length);
    for (const chip of LOCALIZED_SUGGESTED_SEARCHES.fr) {
      expect(SUGGESTED_SEARCHES).toContain(chip.query);
    }
  });

  it('resolves chip labels to their engine query and leaves free text alone', () => {
    expect(resolveSuggestedQuery('IA')).toBe('AI');
    expect(resolveSuggestedQuery('climat')).toBe('climate');
    expect(resolveSuggestedQuery(' actualités du matin ')).toBe('morning news briefing');
    expect(resolveSuggestedQuery('climate')).toBe('climate');
    expect(resolveSuggestedQuery('jardinage')).toBe('jardinage');
    expect(resolveSuggestedQuery('')).toBe('');
  });
});
