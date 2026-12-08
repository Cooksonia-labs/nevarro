import { describe, expect, it } from 'vitest';
import { classifyFrequency } from '../src/services/email/sender-service.js';

/**
 * @param {number[]} dayOffsets
 */
function dates(dayOffsets) {
  return dayOffsets.map((days) => new Date(Date.UTC(2026, 5, 1 + days, 12, 0, 0)));
}

describe('classifyFrequency', () => {
  it('returns null with fewer than 3 samples', () => {
    expect(classifyFrequency([])).toBeNull();
    expect(classifyFrequency(dates([0, 1]))).toBeNull();
  });

  it('classifies daily senders', () => {
    expect(classifyFrequency(dates([0, 1, 2, 3, 4]))).toBe('daily');
  });

  it('classifies weekly senders', () => {
    expect(classifyFrequency(dates([0, 7, 14, 21]))).toBe('weekly');
  });

  it('classifies monthly senders', () => {
    expect(classifyFrequency(dates([0, 30, 61]))).toBe('monthly');
  });

  it('classifies long-gap senders as irregular', () => {
    expect(classifyFrequency(dates([0, 60, 180]))).toBe('irregular');
  });

  it('is order-insensitive', () => {
    expect(classifyFrequency(dates([14, 0, 7, 21]))).toBe('weekly');
  });
});
