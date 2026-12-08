/**
 * Best-effort lookup for the browser's IANA timezone. Falls back to
 * `UTC` when the runtime doesn't expose `Intl.DateTimeFormat`.
 */
export function detectTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}
