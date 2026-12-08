import { describe, expect, it } from 'vitest';
import { formatSeconds, intensity } from '../src/lib/heatmap';

describe('intensity', () => {
  it('returns 0 for empty cells or zero max', () => {
    expect(intensity(0, 100)).toBe(0);
    expect(intensity(50, 0)).toBe(0);
  });
  it('maps proportional values to [0,1] via a sqrt curve', () => {
    // sqrt curve — value=max gives 1, value=max/4 gives 0.5
    expect(intensity(100, 100)).toBeCloseTo(1, 5);
    expect(intensity(25, 100)).toBeCloseTo(0.5, 5);
    expect(intensity(1, 100)).toBeCloseTo(0.1, 5);
  });
  it('clamps overflows to 1', () => {
    expect(intensity(200, 100)).toBe(1);
  });
});

describe('formatSeconds', () => {
  it('uses s under a minute', () => {
    expect(formatSeconds(45)).toBe('45s');
  });
  it('uses m under an hour', () => {
    expect(formatSeconds(60)).toBe('1m');
    expect(formatSeconds(750)).toBe('13m');
  });
  it('uses h or h m past an hour', () => {
    expect(formatSeconds(3600)).toBe('1h');
    expect(formatSeconds(5400)).toBe('1h 30m');
  });
});
