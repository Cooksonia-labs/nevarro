/**
 * Sentinel name personalization.
 *
 * Master-address ingestion stores one *global* issue body shared by every
 * subscriber, so newsletters can't be personalized per-recipient at delivery
 * time. Instead we subscribe to senders using a deliberately-unique "sentinel"
 * name (e.g. first name "Zzsentinel"); the newsletter greets that sentinel in
 * the body, and we swap it for the reading user's own name when serving.
 *
 * Pure + deterministic so the swap is unit-testable in isolation.
 */

/**
 * Escape a string for safe interpolation into HTML. The reading user's display
 * name is user-controlled, so it MUST be escaped before it lands in the issue
 * body — otherwise a hostile name is an HTML-injection vector.
 */
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Build the ordered list of sentinel tokens to look for, longest first so a
 * full-name match ("First Last") is swapped before the bare first name.
 * Returns [] when no sentinel is configured — the swap then becomes a no-op.
 */
export function buildSentinelTokens(first?: string, last?: string): string[] {
  const f = first?.trim();
  const l = last?.trim();
  if (!f) return [];
  const tokens: string[] = [];
  if (l) tokens.push(`${f} ${l}`);
  tokens.push(f);
  if (l) tokens.push(l);
  return tokens;
}

/**
 * Replace every (case-insensitive) occurrence of each sentinel token in `text`
 * with `replacement`. Uses a function replacer so `$`-sequences in a user's
 * name are inserted literally rather than interpreted as regex backreferences.
 *
 * @param replacement the final string to insert. Callers escape it for HTML
 *   contexts (the body) and pass it raw for text contexts (the subject).
 */
export function applySentinel(text: string, tokens: string[], replacement: string): string {
  let out = text;
  for (const token of tokens) {
    if (!token) continue;
    const re = new RegExp(escapeRegExp(token), 'gi');
    out = out.replace(re, () => replacement);
  }
  return out;
}
