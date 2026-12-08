import { describe, expect, it } from 'vitest';
import { passwordStrength } from '../src/lib/password-strength';

describe('passwordStrength', () => {
  it('is weak below 8 characters, whatever the mix', () => {
    expect(passwordStrength('')).toBe('weak');
    expect(passwordStrength('Ab1!')).toBe('weak');
    expect(passwordStrength('Abc12!')).toBe('weak'); // 6 chars
  });

  it('is weak at 8+ characters with no upper/number/symbol', () => {
    expect(passwordStrength('abcdefgh')).toBe('weak');
  });

  it('is fair at 8+ characters with at least one class', () => {
    expect(passwordStrength('abcdefg1')).toBe('fair'); // number only
    expect(passwordStrength('Abcdefgh')).toBe('fair'); // upper only
    expect(passwordStrength('abcdefg!')).toBe('fair'); // symbol only
  });

  it('needs two classes but only 8 chars → still fair (strong requires 12)', () => {
    expect(passwordStrength('Abcdefg1')).toBe('fair');
  });

  it('needs 12 chars but only one class → still fair (strong requires 2 classes)', () => {
    expect(passwordStrength('abcdefghijk1')).toBe('fair'); // 12 chars, number only
  });

  it('is strong at 12+ characters with two or more classes', () => {
    expect(passwordStrength('Abcdefghijk1')).toBe('strong'); // upper + number, 12 chars
    expect(passwordStrength('abcdefghijk1!')).toBe('strong'); // number + symbol, 13 chars
  });
});
