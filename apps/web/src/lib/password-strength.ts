export type Strength = 'weak' | 'fair' | 'strong';

export function passwordStrength(pw: string): Strength {
  if (pw.length < 8) return 'weak';

  const hasUpper = /[A-Z]/.test(pw);
  const hasNum = /[0-9]/.test(pw);
  const hasSymbol = /[^A-Za-z0-9]/.test(pw);
  const score = [hasUpper, hasNum, hasSymbol].filter(Boolean).length;

  if (score >= 2 && pw.length >= 12) return 'strong';
  if (score >= 1 && pw.length >= 8) return 'fair';
  return 'weak';
}
