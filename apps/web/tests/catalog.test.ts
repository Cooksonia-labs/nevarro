import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  publications,
  indexablePublications,
  isIndexable,
  disqualifications,
  listableCategories,
  relatedTo,
  bySlug,
  byDomain,
  EDITORIAL,
  DESCRIPTION_OVERRIDES,
  MIN_CATEGORY_MEMBERS,
  isRealCategory,
  CADENCE_ABOUT_SOMETHING_ELSE,
} from '@nevarro/catalog';
import { categoryMeta, publicationMeta } from '../src/pages/directory/directory.meta';

/**
 * WHY THIS FILE EXISTS
 * ────────────────────
 * `packages/catalog` holds public factual claims about several hundred other
 * people's businesses, from TWO sources with very different provenance: 237
 * hand-curated seed rows, and 353 rows the product's crawler found. Everything
 * here guards one of two failure modes:
 *
 *   1. We publish something the data does not support — a readership number, a
 *      price, a dead link, a page attributed to the wrong publisher.
 *   2. A slug changes. Slugs are permanent once indexed; changing one silently
 *      is how a directory ends up owing redirects forever.
 */

const REPO = join(process.cwd(), '..', '..');
const seed = JSON.parse(
  readFileSync(join(REPO, 'services', 'search', 'data', 'seed_newsletters.json'), 'utf8'),
) as Array<Record<string, unknown>>;

/** The committed snapshot the discovered rows are generated from. */
const crawled = JSON.parse(
  readFileSync(join(REPO, 'packages', 'catalog', 'data', 'crawled.json'), 'utf8'),
) as { rows: Array<Record<string, string | null>> };

const curated = publications.filter((p) => !p.discovered);
const discovered = publications.filter((p) => p.discovered);

describe('published catalog', () => {
  it('holds the seed catalog plus the crawled rows, and knows how big it is', () => {
    // Guard the guard: an empty or truncated dataset would satisfy almost every
    // assertion below by having nothing to check. Both halves are pinned, so
    // losing one source cannot be hidden by the other still being present.
    expect(curated.length).toBe(seed.length);
    expect(curated.length).toBeGreaterThan(200);
    expect(discovered.length).toBeGreaterThan(300);
    expect(publications.length).toBe(curated.length + discovered.length);
  });

  it('has not drifted from the seed it was generated from', () => {
    // The sync script is run by hand, never in CI, so a stale checkout is
    // possible. Compare the fields we actually publish; a drift means someone
    // edited the seed and did not re-run `pnpm --filter @nevarro/catalog sync`.
    const seedByName = new Map(seed.map((r) => [r.name as string, r]));
    const drifted = curated
      .filter((p) => {
        const row = seedByName.get(p.name);
        if (!row) return true;
        const overridden = p.slug in DESCRIPTION_OVERRIDES;
        return (
          (!overridden && row.description !== p.description) ||
          row.category !== p.category ||
          row.region !== p.region ||
          row.signup_url !== p.signupUrl
        );
      })
      .map((p) => p.slug);

    expect(
      drifted,
      'These publications differ from services/search/data/seed_newsletters.json. ' +
        'Re-run `pnpm --filter @nevarro/catalog sync`.\n' +
        drifted.map((s) => `  ${s}`).join('\n'),
    ).toEqual([]);
  });

  it('only ever SHORTENS a crawled description, never rewrites it', () => {
    // 324 of the crawled descriptions end with Substack's own call to action —
    // "Click to read <name>, by <author>, a Substack publication". That is the
    // platform's marketing, not the publisher's description of their work, so
    // the sync strips it.
    //
    // The check is deliberately NOT "re-run the cleaner and compare", which
    // would pass for any cleaner including one that invented prose. It asserts
    // the published text is a PREFIX of what the publisher actually wrote
    // (modulo whitespace): we may drop a trailing sentence, and we may never
    // add a word. A description of someone else's newsletter that we composed
    // is a factual claim with nobody behind it.
    const rawByDomain = new Map(
      crawled.rows.map((r) => [String(r.domain ?? '').split('/')[0], r.description ?? '']),
    );
    const invented: string[] = [];
    for (const p of discovered) {
      const raw = (rawByDomain.get(p.domain) ?? '').replace(/\s+/g, ' ').trim();
      if (!raw.startsWith(p.description)) invented.push(p.slug);
    }
    expect(invented, `descriptions not derived from the crawl:\n${invented.join('\n')}`).toEqual(
      [],
    );

    // And the boilerplate is actually gone — a stripper that matched nothing
    // would satisfy the prefix rule above perfectly.
    const stillBoilerplate = discovered.filter((p) => /click to read/i.test(p.description));
    expect(stillBoilerplate.map((p) => p.slug)).toEqual([]);
    // Non-vacuity: the raw export must CONTAIN the boilerplate this strips, or
    // the rule is guarding a condition that never occurs.
    const rawWithCta = crawled.rows.filter((r) => /click to read/i.test(r.description ?? ''));
    expect(rawWithCta.length).toBeGreaterThan(100);
  });

  it('states a crawled name and domain exactly as the crawl found them', () => {
    const byDomain = new Map(crawled.rows.map((r) => [String(r.domain ?? '').split('/')[0], r]));
    for (const p of discovered) {
      const row = byDomain.get(p.domain);
      expect(row, `${p.slug} has no row in the crawl export`).toBeTruthy();
      expect(p.name, `${p.slug} name`).toBe(String(row!.name).trim());
      if (p.author) expect(p.author).toBe(String(row!.author).trim());
    }
  });

  it('never indexes a crawled row — nobody has verified its signup URL', () => {
    // The crawler records where a newsletter lives; the store synthesises
    // `https://<domain>/` as the signup URL and no one has ever fetched it.
    // Publishing a page that sends a reader to a dead link on a publisher's own
    // site is a broken claim about someone else's business, so these carry
    // UNMEASURED and stay out of the index and the sitemap.
    for (const p of discovered) {
      expect(p.signupUrlVerdict, `${p.slug}`).toBe('UNMEASURED');
      expect(p.signupUrlResolves, `${p.slug}`).toBe(false);
      expect(isIndexable(p), `${p.slug} must not be indexable`).toBe(false);
      expect(disqualifications(p)).toContain('signup URL not verified (crawler-found)');
    }
    // ...and the reason given is not the WRONG one. "did not resolve" would
    // claim we measured it and it failed.
    for (const p of discovered) {
      expect(disqualifications(p).join(' ')).not.toContain('did not resolve');
    }
  });

  it('never publishes a field we cannot source', () => {
    // subscribers, paid and plans are hand-typed with no source and no
    // measured-at. Ranking on an estimate is fine; printing "300,000 readers"
    // on an indexable page about someone else's business is not.
    const FORBIDDEN = ['subscribers', 'paid', 'plans', 'pagerank', 'cadence', 'readTime'];
    const leaked = publications.flatMap((p) =>
      FORBIDDEN.filter((f) => f in (p as unknown as Record<string, unknown>)).map(
        (f) => `${p.slug}.${f}`,
      ),
    );

    expect(
      leaked,
      'The published catalog carries a field the seed has but we must not publish.\n' +
        leaked.map((s) => `  ${s}`).join('\n'),
    ).toEqual([]);
  });

  it('carries no readership or reach claim in any published description', () => {
    // The same rule the sync script enforces, asserted on the OUTPUT — the
    // script guards the input, this guards what shipped. A description reaching
    // a page through an override that reintroduced the claim would pass the
    // script and fail here.
    const CLAIMS = [
      /\b(hundreds of thousands|millions?) of (readers|subscribers)\b/i,
      /\b[\d,.]+\s*(k|m|million|thousand)?\+?\s*(readers|subscribers)\b/i,
      /\bmost[- ]read\b/i,
    ];
    const offenders = publications
      .filter((p) => CLAIMS.some((c) => c.test(p.description)))
      .map((p) => `${p.slug}: ${p.description}`);

    expect(offenders, offenders.join('\n')).toEqual([]);
  });

  it('never links to a signup URL that did not resolve', () => {
    const broken = indexablePublications
      .filter((p) => !p.signupUrlResolves)
      .map((p) => `${p.slug} (${p.signupUrlVerdict})`);

    expect(
      broken,
      'These are indexable but their signup URL 404d or failed to fetch. Publishing ' +
        "a page that sends readers to a dead link on a publisher's own site is a " +
        'broken claim about their business.\n' +
        broken.join('\n'),
    ).toEqual([]);
  });
});

describe('slugs are permanent', () => {
  it('is derived from the name, never from the domain', () => {
    // `Newsletter.id` is the domain, and three rows carry a URL PATH in it
    // (tldr.tech/ai, tldr.tech/webdev, stackoverflow.blog/newsletter) to keep
    // their ids distinct. A slug built from that field would be broken for them
    // and would leak the host into every URL.
    const withPath = publications.filter((p) => p.slug.includes('/') || p.slug.includes('.'));
    expect(
      withPath.map((p) => p.slug),
      'a slug must not contain a host or a path',
    ).toEqual([]);

    expect(bySlug('tldr')?.name).toBe('TLDR');
    expect(bySlug('tldr-ai')?.name).toBe('TLDR AI');
    expect(bySlug('tldr-web-dev')?.name).toBe('TLDR Web Dev');
    expect(bySlug('the-overflow')?.name).toBe('The Overflow');
  });

  it('is unique and URL-safe', () => {
    const slugs = publications.map((p) => p.slug);
    expect(new Set(slugs).size, 'two publications share a slug').toBe(slugs.length);

    const malformed = slugs.filter((s) => !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(s));
    expect(malformed, 'slugs must be lowercase kebab-case').toEqual([]);
  });
});

describe('editorial gates indexability', () => {
  it('has no entry for a publication we do not hold', () => {
    // This caught a real mistake: an entry keyed `react-status` and attributed
    // to Cooper Press, when the catalog holds React Newsletter — a different
    // publication with a different publisher. An orphaned key is the signal
    // that an entry was written from memory rather than from the row.
    const orphans = Object.keys(EDITORIAL).filter((slug) => !bySlug(slug));
    expect(
      orphans,
      'Editorial written for a slug that does not exist. Either the slug is wrong ' +
        'or the entry describes a publication this catalog does not hold — check ' +
        'which, because the second one means the page would name the wrong publisher.\n' +
        orphans.map((s) => `  ${s}`).join('\n'),
    ).toEqual([]);

    const orphanOverrides = Object.keys(DESCRIPTION_OVERRIDES).filter((slug) => !bySlug(slug));
    expect(orphanOverrides, 'description override for an unknown slug').toEqual([]);

    // Same class of mistake one level down: a hand-stated relation pointing at a
    // slug that does not exist silently drops out of `relatedTo` and the page
    // quietly falls back to the derived relations, which is invisible.
    const danglingRelations = Object.entries(EDITORIAL).flatMap(([slug, e]) =>
      (e.relatedSlugs ?? []).filter((r) => !bySlug(r)).map((r) => `${slug} -> ${r}`),
    );
    expect(
      danglingRelations,
      'relatedSlugs pointing at a publication that does not exist\n' + danglingRelations.join('\n'),
    ).toEqual([]);

    // And a publication must not be hand-related to itself.
    const selfRelated = Object.entries(EDITORIAL)
      .filter(([slug, e]) => (e.relatedSlugs ?? []).includes(slug))
      .map(([slug]) => slug);
    expect(selfRelated, 'hand-stated relation to itself').toEqual([]);
  });

  it('publishes only what someone has written about', () => {
    for (const p of indexablePublications) {
      expect(p.slug in EDITORIAL, `${p.slug} is indexable without editorial`).toBe(true);
      expect(
        EDITORIAL[p.slug]!.editorial.length,
        `${p.slug} editorial is too short`,
      ).toBeGreaterThan(120);
    }
    // The directory is smaller than the catalog on purpose, and that is the
    // headline number. If these ever converge, check that editorial was written
    // rather than that the gate was removed.
    expect(indexablePublications.length).toBeGreaterThan(20);
    expect(indexablePublications.length).toBeLessThan(publications.length);
  });

  it('gives every non-indexable publication a stated reason', () => {
    for (const p of publications) {
      if (isIndexable(p)) expect(disqualifications(p)).toEqual([]);
      else expect(disqualifications(p).length, `${p.slug} has no stated reason`).toBeGreaterThan(0);
    }
  });

  /**
   * Cadence has its own test below, because the rule is not "no cadence words".
   * The version that lived here — requiring the word be followed by
   * email/edition/issue — passed "a fast daily briefing", "A weekly digest" and
   * "Weekly and hand-picked", so it enforced almost nothing. Widening it to any
   * cadence word would have gone too far the other way: 17 entries restate a
   * frequency the publication states in its own name or description, and three
   * more use the word about something that is not this publication at all.
   */
  it('never claims a price or a rating in editorial', () => {
    const BANNED = [
      { re: /\$\s?\d|\b\d+\s*(usd|dollars|per month|a month|\/mo)\b/i, what: 'price' },
      // NOT a bare /stars?/ — that matched "Slate Star Codex", a publication's
      // actual name. A rating claim is a NUMBER attached to a scale, so require
      // the number. A rule that fires on a proper noun is a rule someone mutes.
      {
        re: /\b\d(\.\d)?\s*(\/|out of)\s*5\b|\b\d(\.\d)?\s*stars?\b|\brated\s+\d/i,
        what: 'rating',
      },
      { re: /\b[\d,.]+\s*(k|m)?\+?\s*(readers|subscribers)\b/i, what: 'readership' },
    ];
    const offenders = Object.entries(EDITORIAL).flatMap(([slug, e]) =>
      BANNED.filter(({ re }) => re.test(e.editorial)).map(({ what }) => `${slug}: ${what}`),
    );

    expect(
      offenders,
      'editorial may not assert these — see editorial.ts\n' + offenders.join('\n'),
    ).toEqual([]);
  });

  /**
   * Cadence: allowed only when the publication says it itself.
   *
   * The catalog has no cadence field and the one feed sweep measured a FEED,
   * so we must never INTRODUCE a frequency. But a publication called Ruby
   * Weekly is weekly, and 1440's own description says daily — restating the
   * publisher's own word about their own product is not an unsourced claim,
   * and banning it would make the copy worse without making it truer.
   *
   * So the rule is: a cadence word in editorial must already appear in that
   * publication's NAME or its OWN DESCRIPTION. Anything else is us inventing a
   * frequency, which is the thing that actually harms a publisher.
   *
   * Other publications' names are stripped first. "Narrower than JavaScript
   * Weekly" is a reference to a different newsletter, not a cadence claim —
   * the same trap the rating rule already learned from "Slate Star Codex".
   */
  it('only states a cadence the publication states about itself', () => {
    const CADENCE = /\b(daily|weekly|fortnightly|monthly|quarterly|nightly|twice a week)\b/gi;
    const names = publications
      .map((p) => p.name)
      .filter((n) => n.length > 3)
      .sort((a, b) => b.length - a.length);

    const offenders: string[] = [];
    let checked = 0;

    for (const [slug, entry] of Object.entries(EDITORIAL)) {
      const p = bySlug(slug);
      if (!p || !entry.editorial) continue;

      let text = entry.editorial;
      for (const n of names) text = text.split(n).join(' ');

      const hits = [...new Set((text.match(CADENCE) ?? []).map((h) => h.toLowerCase()))];
      if (!hits.length) continue;
      checked++;

      if (slug in CADENCE_ABOUT_SOMETHING_ELSE) continue;

      const ownWords = `${p.name} ${p.description}`.toLowerCase();
      const invented = hits.filter((h) => !ownWords.includes(h));
      if (invented.length) {
        offenders.push(
          `${slug}: editorial says "${invented.join('", "')}" but neither the name ` +
            `("${p.name}") nor the description says so`,
        );
      }
    }

    // Guard the guard. If the name-stripping or the regex broke, nothing is
    // examined and this passes for the wrong reason.
    expect(checked, 'no editorial entry mentions a cadence at all — the scan is broken').toBeGreaterThan(10); // prettier-ignore

    expect(
      offenders,
      'editorial introduced a cadence the publication does not state:\n' + offenders.join('\n'),
    ).toEqual([]);
  });

  it('every cadence exemption names a real entry and gives a reason', () => {
    // An allowlist without a written reason is a way to switch the rule off.
    for (const [slug, why] of Object.entries(CADENCE_ABOUT_SOMETHING_ELSE)) {
      expect(EDITORIAL[slug], `${slug} is exempted but has no editorial`).toBeTruthy();
      expect(why.length, `${slug} exemption has no real reason`).toBeGreaterThan(40);
    }
  });
});

describe('category and related-publication structure', () => {
  it('only lists categories with enough members to fill a page', () => {
    const counts = new Map<string, number>();
    for (const p of publications) counts.set(p.category, (counts.get(p.category) ?? 0) + 1);

    for (const c of listableCategories()) {
      expect(counts.get(c)!, `${c} has too few members for a listing page`).toBeGreaterThanOrEqual(
        MIN_CATEGORY_MEMBERS,
      );
    }
    const thin = [...counts.entries()].filter(([, n]) => n < MIN_CATEGORY_MEMBERS).map(([c]) => c);
    for (const c of thin) expect(listableCategories()).not.toContain(c);
    expect(thin.length, 'the thin-category case must actually be exercised').toBeGreaterThan(0);
  });

  it('gives every indexable publication real related links', () => {
    // A "related" section with nothing in it is a dead end, and a page with a
    // dead end is a page that does not earn its place.
    const stranded = indexablePublications
      .filter((p) => relatedTo(p).length < 2)
      .map((p) => p.slug);
    expect(stranded, 'these have fewer than 2 related publications').toEqual([]);
  });

  it('never relates a publication to itself', () => {
    for (const p of publications) {
      expect(
        relatedTo(p).map((r) => r.slug),
        `${p.slug} relates to itself`,
      ).not.toContain(p.slug);
    }
  });
});

describe('outbound publisher links', () => {
  /**
   * Asserted over the EMITTED HTML, not the component. The rule is about what a
   * reader can click on the page that shipped, and a component test would pass
   * just as happily against a page the prerenderer never wrote.
   */
  const DIST = join(process.cwd(), 'dist', 'newsletter');

  it.runIf(existsSync(DIST))('never offers a link to a signup URL we measured as dead', () => {
    const measuredDead = publications.filter(
      (p) => !p.signupUrlResolves && p.signupUrlVerdict !== 'UNMEASURED',
    );
    // Guard the guard: with nothing measured-dead this passes vacuously.
    expect(measuredDead.length).toBeGreaterThan(5);

    const offenders: string[] = [];
    for (const p of measuredDead) {
      const file = join(DIST, `${p.slug}.html`);
      if (!existsSync(file)) continue;
      const html = readFileSync(file, 'utf8');
      if (html.includes(`href="${p.signupUrl}"`)) offenders.push(p.slug);
    }
    expect(
      offenders,
      `These pages link to a URL we measured as dead:\n${offenders.join('\n')}`,
    ).toEqual([]);
  });

  it.runIf(existsSync(DIST))('still links out for a crawler-found publication', () => {
    // The other half of the rule. Suppressing every unverified link would make
    // the assertion above trivially true and every crawled page a dead end.
    const crawled = publications.filter((p) => p.signupUrlVerdict === 'UNMEASURED');
    expect(crawled.length).toBeGreaterThan(100);
    const linked = crawled.filter((p) => {
      const file = join(DIST, `${p.slug}.html`);
      return existsSync(file) && readFileSync(file, 'utf8').includes(`href="${p.signupUrl}"`);
    });
    expect(linked.length).toBe(crawled.length);
  });
});

describe('"uncategorized" is not a category', () => {
  /**
   * It arrived in bulk with the crawled rows — 80 members, the single largest
   * bucket in the catalog. Left alone it would be the biggest pill on the
   * directory index and a page titled "Uncategorized newsletters": a surface
   * advertising a gap in our own data as if it were a topic, answering no
   * search anyone types.
   */
  it('never becomes a category page', () => {
    // Guard the guard: with nothing uncategorized this passes vacuously.
    const orphans = publications.filter((p) => !isRealCategory(p.category));
    expect(orphans.length).toBeGreaterThan(50);
    // ...and it WOULD qualify on member count alone, so the exclusion is doing
    // real work rather than restating the >= 4 threshold.
    expect(orphans.length).toBeGreaterThan(MIN_CATEGORY_MEMBERS);

    for (const c of listableCategories()) expect(isRealCategory(c)).toBe(true);
    expect(listableCategories()).not.toContain('uncategorized');
  });

  it('leaves those publications reachable anyway', () => {
    // Dropping the category must not drop the publications. They keep their own
    // pages and their breadcrumb goes to the directory index.
    const orphans = publications.filter((p) => !isRealCategory(p.category));
    for (const p of orphans) expect(bySlug(p.slug)).toBeTruthy();
  });
});

describe('a page description never promises a section the page does not have', () => {
  /**
   * Every publication description used to end "What it covers, who it is for,
   * and where to read it." — including the 519 stubs whose page has no "What it
   * covers" heading, because that section is gated on a hand-written EDITORIAL
   * entry and there are 56 of those.
   *
   * The same sentence sat on every CATEGORY page: "47 crypto newsletters, with
   * what each one covers and who writes it", where 0 of the 47 had one. Not a
   * single category had full coverage — engineering, the best, is 13 of 59.
   *
   * These are noindex pages, so it was never a ranking problem. It is the text
   * a share card and an AI summary quote, about other people's publications.
   */

  it('only claims "what it covers" when the publication actually has editorial', () => {
    const CLAIM = /What it covers, who it is for/;
    for (const p of publications) {
      const desc = publicationMeta(p).en.description;
      expect(
        CLAIM.test(desc),
        `${p.slug}: description ${EDITORIAL[p.slug]?.editorial ? 'omits' : 'promises'} ` +
          '"What it covers" but the page says otherwise',
      ).toBe(Boolean(EDITORIAL[p.slug]?.editorial));
    }
  });

  it('only claims related newsletters when there are some', () => {
    const CLAIM = /what else is like it/;
    for (const p of publications) {
      const desc = publicationMeta(p).en.description;
      if (EDITORIAL[p.slug]?.editorial) continue; // that branch makes no related claim
      expect(
        CLAIM.test(desc),
        `${p.slug}: related claim does not match relatedTo() length ${relatedTo(p).length}`,
      ).toBe(relatedTo(p).length > 0);
    }
  });

  it('is non-vacuous — both branches are actually exercised', () => {
    // Without this, the two assertions above pass just as happily against a
    // builder that stopped emitting either sentence.
    const descs = publications.map((p) => publicationMeta(p).en.description);
    expect(descs.filter((d) => /What it covers, who it is for/.test(d)).length).toBeGreaterThan(0);
    expect(descs.filter((d) => /what else is like it/.test(d)).length).toBeGreaterThan(0);
    // And the third branch: exactly the publications with no related at all.
    const bare = publications.filter(
      (p) => !EDITORIAL[p.slug]?.editorial && relatedTo(p).length === 0,
    );
    for (const p of bare) {
      expect(publicationMeta(p).en.description).not.toMatch(/what else is like it/);
    }
  });

  it('does not promise editorial on a category page', () => {
    for (const category of listableCategories()) {
      const members = publications.filter((p) => p.category === category);
      const desc = categoryMeta(category, 1, members.length).en.description;
      const covered = members.filter((p) => EDITORIAL[p.slug]?.editorial).length;
      expect(
        desc,
        `${category} claims editorial for all ${members.length} members; ${covered} have it`,
      ).not.toMatch(/what each one covers/i);
    }
  });
});

/**
 * The bridge from a discovery result (keyed by domain) to a page (keyed by a
 * slug derived from the name).
 */
describe('byDomain', () => {
  it('resolves a domain the catalog publishes a page for', () => {
    const p = publications.find((x) => x.domain === 'stratechery.com');
    expect(p).toBeTruthy();
    expect(byDomain('stratechery.com')?.slug).toBe(p!.slug);
  });

  it('ignores scheme, www, case and a trailing slash', () => {
    const want = byDomain('stratechery.com')?.slug;
    expect(want).toBeTruthy();
    for (const spelling of [
      'https://stratechery.com',
      'https://www.stratechery.com/',
      'STRATECHERY.COM',
      'stratechery.com/',
    ]) {
      expect(byDomain(spelling)?.slug).toBe(want);
    }
  });

  it('returns undefined for a domain we publish nothing about', () => {
    expect(byDomain('not-a-real-newsletter-domain.example')).toBeUndefined();
    expect(byDomain('')).toBeUndefined();
  });

  /**
   * The case a plain `Map<domain, Publication>` gets silently wrong.
   *
   * TLDR, TLDR AI and TLDR Web Dev all carry `tldr.tech`. A map would resolve
   * every one of them to whichever was built last, so a card for TLDR AI would
   * link — confidently — to TLDR's page.
   */
  describe('a domain shared by several publications', () => {
    const shared = publications.filter((p) => p.domain === 'tldr.tech');

    it('really is shared, or the rest of this block is vacuous', () => {
      expect(shared.length).toBeGreaterThan(1);
    });

    it('refuses to guess with no hint', () => {
      expect(byDomain('tldr.tech')).toBeUndefined();
    });

    it('resolves each one by its own signup URL', () => {
      for (const p of shared) {
        expect(byDomain(p.domain, { signupUrl: p.signupUrl })?.slug).toBe(p.slug);
      }
    });

    it('resolves each one by name when the signup URL does not match', () => {
      for (const p of shared) {
        expect(
          byDomain(p.domain, { signupUrl: 'https://elsewhere.example/', name: p.name })?.slug,
        ).toBe(p.slug);
      }
    });

    it('still refuses when the hints match none of them', () => {
      expect(
        byDomain('tldr.tech', { signupUrl: 'https://elsewhere.example/', name: 'Something Else' }),
      ).toBeUndefined();
    });
  });

  /**
   * A publisher who opted out is filtered at the source. A lookup that reached
   * around that would link to a page we do not serve.
   */
  it('never resolves to a publication that is not in the catalog', () => {
    for (const p of publications.slice(0, 40)) {
      const hit = byDomain(p.domain, { signupUrl: p.signupUrl, name: p.name });
      if (hit) expect(bySlug(hit.slug)).toBeTruthy();
    }
  });
});
