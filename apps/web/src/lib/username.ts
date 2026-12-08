/** One-line rules blurb, shown wherever a username can be edited. */
export const USERNAME_RULES = '3–20 characters: letters, numbers, and underscores — no spaces.';

/**
 * Client-side mirror of the API's username schema (`UsernameBody`): 3–20
 * chars of `[a-zA-Z0-9_]`. Returns a specific, user-facing error for the
 * first rule the (already-trimmed) value breaks, or null when valid — so
 * people are told exactly what to fix instead of a generic rejection.
 */
export function usernameError(value: string): string | null {
  if (/\s/.test(value)) return 'No spaces — try an underscore (_) instead.';
  if (value.length < 3) return 'Too short — use at least 3 characters.';
  if (value.length > 20) return 'Too long — 20 characters max.';
  if (!/^[a-zA-Z0-9_]+$/.test(value))
    return 'Only letters, numbers, and underscores — no other symbols or accents.';
  return null;
}
