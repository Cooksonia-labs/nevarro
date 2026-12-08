import { describe, expect, it } from 'vitest';
import { effectivePlan } from '../../src/core/effective-plan.js';

describe('effectivePlan', () => {
  const future = new Date(Date.now() + 60_000);
  const past = new Date(Date.now() - 60_000);

  it('treats a FREE user with an open credit window as PAID', () => {
    expect(effectivePlan({ plan: 'FREE', paidUntil: future })).toBe('PAID');
  });

  it('leaves a FREE user with no credit as FREE', () => {
    expect(effectivePlan({ plan: 'FREE', paidUntil: null })).toBe('FREE');
  });

  it('leaves a FREE user with an expired credit as FREE', () => {
    expect(effectivePlan({ plan: 'FREE', paidUntil: past })).toBe('FREE');
  });

  it('never lets a credit downgrade a real paying user', () => {
    expect(effectivePlan({ plan: 'PAID', paidUntil: null })).toBe('PAID');
    expect(effectivePlan({ plan: 'GROUP', paidUntil: past })).toBe('GROUP');
  });
});
