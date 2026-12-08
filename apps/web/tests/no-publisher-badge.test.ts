import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { directoryPublications, isIndexable } from '../src/lib/directory';
import { renderRoute } from '../src/entry-prerender';

/**
 * WHY THIS FILE EXISTS
 * ────────────────────
 * A publication page must not offer the publisher a copy-paste embed snippet.
 * Not a badge, not a link-back, not a "grab the code" block — none of it, in any
 * markup. Two different versions of that feature have shipped and both have been
 * removed, so this guard exists to make the third attempt fail in CI rather than
 * in production.
 *
 * THE FIRST ONE: "Put this on your site"
 * ──────────────────────────────────────
 * A rendered badge plus a copy-paste `<img>` snippet pointing at
 * `/badge/<slug>.svg` on our own origin. Two things were wrong, and the ordering
 * matters because only the second is a security bug rather than a judgement call.
 *
 *  1. The snippet existed to be pasted onto other people's websites. Every
 *     render there is a request to us carrying that site's readers' IP,
 *     user-agent and `Referer`. Those readers never visited Nevarro and were
 *     never asked. Whatever it was called, that is a third-party tracking
 *     pixel with our name on it, sitting under someone else's masthead.
 *
 *  2. `/badge/<slug>.svg` was served from OUR origin with content built from
 *     the catalog. An SVG is only inert inside an `<img>`; fetched as a
 *     document — a link, a pasted URL, a new tab — it executes script in the
 *     origin that served it. That made `/badge/*` a permanent, catalog-fed
 *     script-injection surface on nevarroapp.com, sitting on the same origin
 *     as the signed-in app and its session cookie. The escaping in the old
 *     `lib/badge.ts` was in fact correct; "the current escaping is correct" is
 *     a statement about today's code, not a reason to keep an XSS-shaped
 *     surface alive for an embed widget nobody asked for.
 *
 * THE SECOND ONE: "Link to this page from your site"
 * ──────────────────────────────────────────────────
 * `PublisherLinkBack` + `src/lib/publisher-embed.ts` — the same card and the same
 * copy-paste offer, with the mark INLINE rather than fetched from our origin.
 *
 * Read this part carefully, because it is the part that matters for whoever is
 * here next. That version was NOT removed for the two reasons above, and it did
 * not share them: an inline SVG issues no request to us when it renders, and the
 * bytes are served from the publisher's origin, so neither the tracking-pixel
 * property nor the document-fetch script surface applied. The file said so, at
 * length and correctly, and this guard was extended at the time to prove it.
 *
 * It was removed anyway, on an explicit product decision (2026-10-10): Nevarro
 * does not hand publishers an embed snippet. That is the rule the assertions
 * below encode. The two numbered problems are history, not the test — do not
 * reason from "my version avoids both" to "therefore mine is allowed", because
 * that is precisely the reasoning that reintroduced this once already and put it
 * in front of every reader on nevarroapp.com for weeks. A new embed needs a new
 * decision from the maintainer, not a new justification in a comment.
 *
 * WHAT THIS FILE ASSERTS
 * ──────────────────────
 * The rendered page first, because that is what ships and a source grep can be
 * satisfied by code that never runs. Then the source, because a page can be
 * clean while a build step still writes the SVGs to `dist/`.
 *
 * `scripts/verify-web-routing.sh` holds the other half against the served bytes:
 * that `/badge/*.svg` is not served and no publication page carries a snippet,
 * whatever is in the repo.
 */

const WEB_ROOT = process.cwd();

/**
 * Strings that only appear if some part of either embed is back.
 *
 * The first group fingerprints the `<img src="/badge/…">` badge, the second the
 * inline-SVG link-back. Identifiers as well as copy: renaming the component
 * while keeping the feature is the likeliest way back in, and the copy alone
 * would miss a reworded card.
 */
const BADGE_MARKERS = [
  // "Put this on your site" — the origin-served badge.
  'Put this on your site',
  'Embed code',
  '/badge/',
  'badgeEmbed',
  'badgeSvg',
  // "Link to this page from your site" — the inline-SVG link-back.
  'Link to this page from your site',
  'loads nothing from us',
  'PublisherLinkBack',
  'publisher-embed',
  'embedSnippet',
  'snippetMakesNoRequestToUs',
];

function sourceFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist') continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...sourceFiles(full));
    } else if (['.ts', '.tsx', '.mjs', '.js'].includes(extname(entry))) {
      out.push(full);
    }
  }
  return out;
}

/**
 * Comments are stripped before scanning, because the tombstones left behind by
 * the removal quote the exact copy they forbid. Without this the guard fails on
 * its own explanation — the failure mode that teaches the next person to delete
 * the guard rather than the badge.
 */
function withoutComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((line) => {
      const t = line.trim();
      return !t.startsWith('//') && !t.startsWith('*');
    })
    .join('\n');
}

describe('publication pages offer no publisher embed, in any form', () => {
  it('renders a publication page with no badge, no link-back snippet, and no /badge link', async () => {
    const p = directoryPublications().filter(isIndexable)[0];
    expect(
      p,
      'no indexable publication to render — the assertions below would be vacuous',
    ).toBeDefined();

    const { html, leafPath } = await renderRoute(`/newsletter/${p.slug}`);

    // Guard the guard. An empty render, or a silent fall-through to the `*`
    // route, would satisfy every "does not contain" assertion below while
    // proving nothing at all.
    expect(leafPath, 'did not match the publication route').toContain('newsletter');
    expect(html).toContain(p.name);
    expect(html, 'the publisher correction path is missing — wrong page rendered').toContain(
      'Do you publish',
    );

    for (const marker of BADGE_MARKERS) {
      expect(html, `the rendered publication page contains "${marker}"`).not.toContain(marker);
    }

    // The two containers a copy-paste snippet has to be in to be copy-pasteable.
    // `<textarea>` was the badge's; `<pre>` was the link-back's, and it was the
    // only one on the page either way.
    expect(html).not.toContain('<textarea');
    expect(html, 'a <pre> is back on the publication page — snippet block?').not.toContain('<pre');

    // Independent of both, and of whatever the next one gets called: markup
    // escaped INTO the page body is a snippet being handed over. Nothing else on
    // a publication page has a reason to print an anchor as text.
    expect(html, 'escaped markup in the page body — that is a copy-paste snippet').not.toContain(
      '&lt;a href=&quot;',
    );
    expect(html).not.toContain('&lt;svg');
  });

  it('has no badge or embed generator module', () => {
    for (const mod of ['src/lib/badge.ts', 'src/lib/publisher-embed.ts']) {
      expect(existsSync(join(WEB_ROOT, mod)), `${mod} is back — it builds an embed snippet`).toBe(
        false,
      );
    }
  });

  it('has no source that builds, emits or links a badge', () => {
    const offenders: string[] = [];
    for (const file of [
      ...sourceFiles(join(WEB_ROOT, 'src')),
      ...sourceFiles(join(WEB_ROOT, 'scripts')),
    ]) {
      const code = withoutComments(readFileSync(file, 'utf8'));
      for (const marker of [...BADGE_MARKERS, 'BADGES']) {
        if (code.includes(marker)) offenders.push(`${file.slice(WEB_ROOT.length + 1)} → ${marker}`);
      }
    }
    expect(offenders, `badge code is back:\n${offenders.join('\n')}`).toEqual([]);
  });

  it('exposes no BADGES export from the prerender entry for the build to write', async () => {
    const entry = await import('../src/entry-prerender');
    expect(
      Object.keys(entry),
      'entry-prerender exports BADGES again — prerender.mjs will write dist/badge/',
    ).not.toContain('BADGES');
  });
});
