import { EDITORIAL, relatedTo, type Publication } from '@nevarro/catalog';
import type { PageMeta } from '../../lib/page-meta';
import type { LocalizedCopy } from '../../lib/i18n/language';
import { PAGE_SIZE } from '../../lib/directory';

/**
 * Titles and descriptions for the directory, built per page.
 *
 * These are generated rather than hand-written, which is a risk worth naming:
 * generated meta is how a site ends up with two hundred pages whose titles
 * differ only by a slug, and the pre-renderer refuses two pages that share a
 * title precisely to catch that. Each builder below therefore varies on
 * something a reader would actually distinguish — the publication's own name
 * and what it covers, the category, the page number — never on the slug alone.
 *
 * English only. The directory is not translated, and a machine-translated
 * description of someone else's publication is a claim about their business in
 * a language nobody checked.
 */

const CATEGORY_LABELS: Record<string, string> = {
  ai: 'AI',
  business: 'business',
  crypto: 'crypto',
  culture: 'culture',
  design: 'design',
  engineering: 'engineering',
  finance: 'finance',
  marketing: 'marketing',
  news: 'news',
  politics: 'politics',
  productivity: 'productivity',
  startups: 'startup',
  tech: 'technology',
};

export function categoryLabel(category: string): string {
  return CATEGORY_LABELS[category] ?? category;
}

/** " — page 3" or "", so page 1 keeps the clean title. */
function pageSuffix(page: number): string {
  return page > 1 ? ` — page ${page}` : '';
}

export function directoryMeta(page: number, total: number): LocalizedCopy<PageMeta> {
  const showing = page > 1 ? ` Page ${page}.` : '';
  return {
    en: {
      // The title is deliberately unchanged by the search work. It is the
      // established one for this URL, `scripts/verify-web-routing.sh` pins it,
      // and the pre-renderer rejects two pages sharing a title — a good reason
      // not to reshuffle the one page every other directory page links to.
      title: `Newsletter directory${pageSuffix(page)} — Nevarro`,
      description:
        `Search ${total} newsletters by topic, title or writer — technology, AI, finance, ` +
        `engineering, business and more. No account needed.${showing}`,
    },
  };
}

export function categoryMeta(
  category: string,
  page: number,
  total: number,
): LocalizedCopy<PageMeta> {
  const label = categoryLabel(category);
  const showing = page > 1 ? ` Page ${page} of ${Math.ceil(total / PAGE_SIZE)}.` : '';
  return {
    en: {
      title: `${label.charAt(0).toUpperCase()}${label.slice(1)} newsletters${pageSuffix(page)} — Nevarro`,
      // No "with what each one covers and who writes it" here, and it is not a
      // style preference: that sentence was false on EVERY category page.
      // "What it covers" comes from a hand-written EDITORIAL entry, and there
      // are 56 of those across 575 publications. /newsletters/crypto claimed it
      // for 47 publications of which exactly 0 have one; 13 other categories
      // had the same zero. Even the best-covered category, engineering, is
      // 13 of 59 — so no category page could honestly make the promise.
      // Describe the list, which is the thing that is actually there.
      description:
        `Browse ${total} ${label} newsletters in the Nevarro directory. ` +
        `No account needed.${showing}`,
    },
  };
}

/**
 * A publication page's description is its own hand-curated one-liner, plus the
 * author where we know it — the two facts a searcher looking for this
 * publication by name actually wants confirmed.
 *
 * Deliberately not "Read <name> on Nevarro. Subscribe to <name>." — a template
 * that varies only by the name produces two hundred near-identical
 * descriptions, which is the thing search engines discount.
 */
export function publicationMeta(p: Publication): LocalizedCopy<PageMeta> {
  // Four authors already end in a period ("Rainbow Media Co.", "DO. SEE. EAT.
  // DRINK."), which rendered as "Written by Rainbow Media Co.." on their pages.
  const author = p.author?.replace(/\.$/, '');
  const byline = author ? ` Written by ${author}.` : '';

  // The tail names the sections the page ACTUALLY has, which is why it has
  // three branches rather than one string.
  //
  // "What it covers" is a promise about a heading that only exists when the
  // publication has a hand-written EDITORIAL entry — 56 of 575. The other 519
  // shipped a description promising a section their page does not contain.
  // They are noindex, so this is not a ranking problem; it is still the text a
  // share card and an AI summary quote.
  //
  // The third branch exists because the obvious two-branch version reintroduced
  // the same bug one page further along: `parentdata` is the single publication
  // with no related newsletters at all (sole member of `parenting`, Global, no
  // citation edges), so "and what else is like it" was false for exactly one
  // page. Checked against the built HTML rather than reasoned about.
  const tail = EDITORIAL[p.slug]?.editorial
    ? ' What it covers, who it is for, and where to read it.'
    : relatedTo(p).length > 0
      ? ' Where to read it, and what else is like it.'
      : ' Where to read it.';

  return {
    en: {
      title: `${p.name} — newsletter — Nevarro`,
      description: `${p.description}${byline}${tail}`,
    },
  };
}
