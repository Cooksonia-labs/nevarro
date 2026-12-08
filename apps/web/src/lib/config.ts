/**
 * Build-time service origins, resolved in exactly one place so no component
 * carries its own fallback. Dev values come from `apps/web/.env.development`
 * (auto-loaded by Vite in dev) and `test.env` in `vitest.config.ts`; production
 * builds must bake real origins in via build args — `vite.config.ts` fails the
 * build when they're missing, so a deployed bundle can never fall back to a
 * developer's localhost.
 */

/** API origin (Fastify), e.g. https://api.nevarroapp.com */
export const API_BASE: string = import.meta.env.VITE_API_URL;

/** Search-engine origin (Python FastAPI), e.g. https://search.nevarroapp.com */
export const SEARCH_BASE: string = import.meta.env.VITE_SEARCH_URL;

/**
 * The one origin this site canonicalises to. Lives here rather than in
 * `page-meta.ts` because the pre-renderer needs it to write `<link
 * rel="canonical">` and `og:url` into the served HTML, and importing the whole
 * head-manager to read one string would drag a browser-only module into the
 * build script. Dev and preview hosts still canonicalise to production, which
 * is the entire point of the tag.
 */
export const CANONICAL_ORIGIN = 'https://nevarroapp.com';

/**
 * Canonical public web origin for links we hand to users (referral links and
 * anything else that leaves the app). Defaults to the current origin — correct
 * in production — and can be pinned with VITE_PUBLIC_APP_URL when the build
 * runs somewhere whose own origin isn't the canonical one (previews, internal
 * mirrors).
 *
 * The `typeof window` guard is not defensive padding: this was the ONLY
 * module-scope browser access anywhere on the public page tree, and every
 * public page reaches it transitively (page-meta.ts → i18n/language.tsx →
 * here). Without the guard, importing any page under Node throws before the
 * pre-renderer gets a chance to run. Falls back to the production origin rather
 * than an empty string, so a value read during pre-rendering is still correct.
 */
export const PUBLIC_APP_ORIGIN: string =
  import.meta.env.VITE_PUBLIC_APP_URL ??
  (typeof window === 'undefined' ? CANONICAL_ORIGIN : window.location.origin);
