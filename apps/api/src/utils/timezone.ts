/**
 * True when `tz` is an IANA timezone the runtime can resolve. Used to guard
 * client-supplied zones before persisting them (signup + login resync), so a
 * junk value falls back to the column default of UTC rather than corrupting
 * the account.
 */
export function isValidTimezone(tz: string): boolean {
  if (!tz) return false;
  try {
    // Constructing with an unknown/invalid zone throws a RangeError.
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}
