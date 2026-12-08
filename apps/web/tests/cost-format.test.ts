import { describe, expect, it } from 'vitest';
import {
  formatDollars,
  formatDollarsCompact,
  formatPercent,
  quartileOf,
  quartileToneClass,
} from '../src/lib/cost/format';

describe('formatDollars', () => {
  it('renders cents as $X.XX with two decimals', () => {
    expect(formatDollars(0)).toBe('$0.00');
    expect(formatDollars(150)).toBe('$1.50');
    expect(formatDollars(1499)).toBe('$14.99');
    expect(formatDollars(100000)).toBe('$1000.00');
  });
});

describe('formatDollarsCompact', () => {
  it('drops decimals for round-dollar and big values', () => {
    expect(formatDollarsCompact(1500)).toBe('$15');
    expect(formatDollarsCompact(10000)).toBe('$100');
    expect(formatDollarsCompact(12345)).toBe('$123');
  });

  it('keeps two decimals for sub-$100 fractional values', () => {
    expect(formatDollarsCompact(149)).toBe('$1.49');
    expect(formatDollarsCompact(75)).toBe('$0.75');
  });
});

describe('formatPercent', () => {
  it('renders rate as integer percent by default', () => {
    expect(formatPercent(0)).toBe('0%');
    expect(formatPercent(0.2)).toBe('20%');
    expect(formatPercent(1)).toBe('100%');
  });
  it('honours requested digits', () => {
    expect(formatPercent(0.205, 1)).toBe('20.5%');
  });
});

describe('quartileOf', () => {
  const pop = [50, 100, 150, 200, 250, 300, 350, 400];

  it('assigns the cheapest values to Q1', () => {
    expect(quartileOf(50, pop)).toBe(1);
    expect(quartileOf(100, pop)).toBe(1);
  });

  it('ranks middle bands as Q2 and Q3', () => {
    expect(quartileOf(150, pop)).toBe(2);
    expect(quartileOf(200, pop)).toBe(2);
    expect(quartileOf(250, pop)).toBe(3);
    expect(quartileOf(300, pop)).toBe(3);
  });

  it('flags the most expensive values as Q4', () => {
    expect(quartileOf(350, pop)).toBe(4);
    expect(quartileOf(400, pop)).toBe(4);
    expect(quartileOf(99999, pop)).toBe(4);
  });

  it('returns Q1 for an empty population', () => {
    expect(quartileOf(500, [])).toBe(1);
  });
});

describe('quartileToneClass', () => {
  it('maps quartile to a colour token class', () => {
    expect(quartileToneClass(1)).toContain('--success');
    expect(quartileToneClass(2)).toContain('--n-700');
    expect(quartileToneClass(3)).toContain('--spend');
    expect(quartileToneClass(4)).toContain('--danger');
  });
});
