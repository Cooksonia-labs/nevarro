/**
 * Validate a post-login return path.
 *
 * `?next=` is attacker-controllable — it arrives in a URL anyone can put in an
 * email — so it is never used as-is. The rule is "a path inside this app, and
 * nothing else": anything the browser could read as another origin is dropped
 * and the caller falls back to the default landing page.
 *
 * The cases that matter, and why a naive `startsWith('/')` fails them:
 *
 * - `//evil.com` is a **protocol-relative URL**. It starts with `/`, and a
 *   browser navigates to `https://evil.com`. This is the classic open redirect.
 * - `/\evil.com` and `/\/evil.com` — several browsers normalise a backslash to
 *   a forward slash, so these become protocol-relative too.
 * - `https://evil.com` and `javascript:…` are rejected by the leading-`/` rule,
 *   but are listed here because they are what people expect this to be about.
 *
 * Returns the path when it is safe, or `null` — never a corrected value, so a
 * caller can't accidentally treat "sanitised" as "verified".
 */
export function safeInternalPath(raw: string | null | undefined): string | null {
  if (!raw) return null;
  if (!raw.startsWith('/')) return null;
  // Protocol-relative, in either slash direction.
  if (raw.startsWith('//') || raw.startsWith('/\\')) return null;
  // Control characters (notably NUL, CR and LF) can truncate or split the
  // value in a downstream parser; refuse outright rather than stripping.
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(raw)) return null;
  return raw;
}

/** The current location as a `next` value: path + query + hash. */
export function currentPathFor(location: {
  pathname: string;
  search: string;
  hash: string;
}): string {
  return `${location.pathname}${location.search}${location.hash}`;
}
