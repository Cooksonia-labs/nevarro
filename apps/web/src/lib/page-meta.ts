import { useEffect } from 'react';
import { CANONICAL_ORIGIN } from './config';
import { useLanguage, type LocalizedCopy } from './i18n/language';

/**
 * Per-route document head for the public surface: title, meta description,
 * matching og:title/og:description, and a canonical link. Deliberately not a
 * head-manager library — the public pages are the only consumers, and a
 * single effect that mutates the tags index.html already ships keeps the
 * bundle free of another dependency.
 *
 * Copy follows the colocated `{ en, fr }` dictionary convention from
 * `lib/i18n/language.tsx`, so titles react to the language toggle.
 */

/**
 * Mirrors the static defaults in index.html — restored on unmount so authed
 * routes (which don't call this hook) fall back to the shipped head.
 *
 * Exported because the pre-renderer asserts against them: a page whose emitted
 * title is still `Nevarro` is a page whose meta never resolved, and that has to
 * fail the build rather than ship as a duplicate of every other page.
 *
 * THREE COPIES OF THESE TWO STRINGS MUST MOVE TOGETHER — here, the two `<meta>`
 * tags in `index.html`, and the hardcoded pair in
 * `apps/web/scripts/assert-prerendered.mjs`. That script runs in CI against the
 * built `dist` and cannot import from `src`, so it re-declares them. The
 * asymmetry is the danger: these values are used as a SENTINEL ("this page's
 * meta never resolved"), so changing one copy and not the others does not fail
 * anything — it makes the check match nothing and quietly stop being able to
 * fail. A gate that can only pass is worse than no gate. If you edit either
 * string, grep the literal across the repo first and prove the check still
 * bites (point a page's meta at the new default and watch it go red).
 */
export const DEFAULT_TITLE = 'Nevarro';
export const DEFAULT_DESCRIPTION =
  "A newsletter reader and discovery app. Find newsletters you'll actually read, keep them in one place, and read them without the rest of your inbox.";

export interface PageMeta {
  /** Full document title, e.g. "Pricing — Nevarro". */
  title: string;
  /** ~150-char meta description; also mirrored into og:description. */
  description: string;
}

function upsertMeta(attr: 'name' | 'property', key: string, content: string): void {
  let el = document.head.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function setCanonical(path: string | undefined): void {
  const existing = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (path === undefined) {
    existing?.remove();
    return;
  }
  const el =
    existing ??
    (() => {
      const link = document.createElement('link');
      link.setAttribute('rel', 'canonical');
      document.head.appendChild(link);
      return link;
    })();
  el.setAttribute('href', `${CANONICAL_ORIGIN}${path}`);
}

/**
 * Ask crawlers not to index this state — and REMOVE the tag when they should.
 *
 * Symmetric with `setCanonical` on purpose. This is a single-page app: the head
 * is mutated in place on every route change, so a tag that is only ever added
 * would strand `noindex` on the next page the reader navigates to. That failure
 * is silent, survives until someone runs a crawl, and deindexes real pages.
 */
function setRobots(noindex: boolean): void {
  const existing = document.head.querySelector<HTMLMetaElement>('meta[name="robots"]');
  if (!noindex) {
    existing?.remove();
    return;
  }
  // `follow`, not `none`: the links out of a search result page lead to the
  // publication pages we very much do want crawled. Only this listing is thin.
  (
    existing ??
    document.head.appendChild(Object.assign(document.createElement('meta'), { name: 'robots' }))
  ).setAttribute('content', 'noindex, follow');
}

function applyHead(
  title: string,
  description: string,
  canonicalPath: string | undefined,
  noindex: boolean,
): void {
  document.title = title;
  upsertMeta('name', 'description', description);
  upsertMeta('property', 'og:title', title);
  upsertMeta('property', 'og:description', description);
  // A `noindex` page claims NO canonical, and the two must never ship together.
  // Google treats `noindex` + a canonical pointing at a different URL as a
  // conflicting signal and may resolve it by applying the `noindex` to the
  // canonical TARGET — so pairing them here would risk deindexing /newsletters
  // itself, which is the opposite of what suppressing the query permutations is
  // for. `NOT_FOUND_ROUTE` already omits its canonical for the same reason.
  setCanonical(noindex ? undefined : canonicalPath);
  setRobots(noindex);
}

/**
 * Title-only variant for the authed app: sets `document.title` to
 * "<title> — Nevarro" and restores the default on unmount. No description /
 * og / canonical — private pages must not claim crawler metadata. Pass
 * `null`/`undefined` while the contextual part is still loading (e.g. an
 * issue subject) to leave the current title untouched until it resolves.
 */
export function useDocumentTitle(title: string | null | undefined): void {
  useEffect(() => {
    if (title) document.title = `${title} — ${DEFAULT_TITLE}`;
  }, [title]);

  useEffect(() => {
    return () => {
      document.title = DEFAULT_TITLE;
    };
  }, []);
}

/**
 * Set the document head for the current page in the active language.
 *
 * @param copy   Colocated `{ en, fr }` title + description dictionary.
 * @param path   Route path for the canonical link (e.g. `'/pricing'`).
 *               Omit on pages that must not claim a canonical URL (404).
 * @param options.noindex
 *               Ask crawlers to skip this STATE of the route. For a listing
 *               whose query string generates unbounded permutations — a search
 *               result page — the page itself is worth indexing and the results
 *               are not. Setting this drops the canonical too; see `applyHead`.
 */
export function usePageMeta(
  copy: LocalizedCopy<PageMeta>,
  path?: string,
  options?: { noindex?: boolean },
): void {
  const { lang } = useLanguage();
  const { title, description } = copy[lang] ?? copy.en;
  const noindex = options?.noindex ?? false;

  useEffect(() => {
    applyHead(title, description, path, noindex);
  }, [title, description, path, noindex]);

  // Restore the static head on unmount. Route swaps run this cleanup before
  // the next page's effect, so back-to-back marketing pages don't flicker.
  // `false` here is what clears a `noindex` left by the page being left.
  useEffect(() => {
    return () => applyHead(DEFAULT_TITLE, DEFAULT_DESCRIPTION, undefined, false);
  }, []);
}
