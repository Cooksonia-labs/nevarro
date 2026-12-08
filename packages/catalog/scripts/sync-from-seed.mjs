/**
 * Regenerate the PUBLISHED catalog from the search service's seed.
 *
 * Two things are deliberately separate here, and conflating them is the mistake
 * this package exists to prevent:
 *
 *   `services/search/data/seed_newsletters.json` is what the search service
 *   RANKS. It carries fields that are fine for ranking and not fine for
 *   publishing — `subscribers` in particular is a hand-typed integer with no
 *   source and no measured-at, and it drives a popularity sort. Ranking on an
 *   estimate is reasonable. Printing "300,000 readers" on an indexable page
 *   about someone else's business is not.
 *
 *   `packages/catalog/src/publications.json` is what we PUBLISH. It is a
 *   deliberately narrower projection: the hand-curated editorial fields, a
 *   permanent slug, and a measured verdict on whether the signup URL resolves.
 *
 * This script is run by hand (`pnpm --filter @nevarro/catalog sync`), never in
 * CI. `apps/web/tests/catalog-drift.test.ts` fails if the factual fields drift
 * from the seed, so a stale checkout is visible rather than silent.
 *
 * It also cannot run in the web Docker build — `services/` is not in that build
 * context (`apps/web/Dockerfile` copies only `packages` and `apps/web`). That is
 * exactly why the output is committed to a workspace package rather than read
 * from `services/` at build time.
 *
 * WHAT IS DELIBERATELY NOT COPIED, and why:
 *
 *   subscribers  Hand-typed, unsourced, undated. `expand_catalog.py` says the
 *                catalog is "curated, not scraped"; the readership numbers came
 *                with it and were never measured. Never publish a reader count.
 *   paid, plans  Only 9 of 237 rows carry them, so 228 rows would read as "free"
 *                by absence rather than by evidence. The prices are hand-typed
 *                with no date either, and a wrong price about a competitor's
 *                product is the kind of thing a publisher corrects in public.
 *                If prices are ever published they get verified on the day, with
 *                the date on the page — the standard the comparison pages use.
 *   provider     Internal routing detail (substack / beehiiv / custom). Says
 *                nothing a reader wants and invites "powered by" inferences.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PKG = join(dirname(fileURLToPath(import.meta.url)), '..');
const REPO = join(PKG, '..', '..');
const SEED = join(REPO, 'services', 'search', 'data', 'seed_newsletters.json');
const FINGERPRINT = join(REPO, 'services', 'search', 'data', 'signup_fingerprint.json');
const CITATIONS = join(REPO, 'services', 'search', 'data', 'seed_citations.json');
const CRAWLED = join(PKG, 'data', 'crawled.json');
const OUT = join(PKG, 'src', 'publications.json');

/**
 * Slugs are derived from the publication NAME, never from `Newsletter.id`.
 *
 * `Newsletter.id` is `self.domain` (services/search/app/catalog.py), and
 * `followups/catalog-id-conflates-publication-and-host.md` documents why that
 * cannot be a URL: three rows carry a URL *path* in the domain field
 * (`tldr.tech/ai`, `tldr.tech/webdev`, `stackoverflow.blog/newsletter`) purely
 * to keep their ids distinct, because TLDR publishes three newsletters from one
 * host. Slugging the name gives `tldr`, `tldr-ai`, `tldr-web-dev` and
 * `the-overflow` — distinct, readable, and free of the host entirely. That
 * followup's "what the fix is" section describes exactly this field.
 *
 * Verified zero collisions across all 237 names. A collision is a hard error
 * below rather than a silent suffix, because a slug is permanent once indexed
 * and `-2` is not a URL anyone should inherit.
 */
function slugify(name) {
  return name
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * The crawler-discovered rows, snapshotted from production.
 *
 * Re-export with (read-only, from inside Railway because the database is only
 * on an internal hostname):
 *
 *   railway ssh --service search -- python -c "…select domain, provider, name,
 *   description, category, author, referrers from search_catalog_newsletter…"
 *
 * These are NOT the curated seed and are not treated as it. Nobody has checked
 * their signup URLs, so none of them is indexable — see `signupUrlVerdict`
 * below and `isIndexable` in src/index.ts. They exist so the directory reflects
 * what the product actually knows about, and so a publisher who finds their
 * page has somewhere to object.
 */
const crawled = JSON.parse(readFileSync(CRAWLED, 'utf8'));

/**
 * Strip the platform's own call-to-action out of a scraped description.
 *
 * 324 of the 438 crawled descriptions end with Substack's boilerplate — "Click
 * to read <name>, by <author>, a Substack publication". That is Substack's
 * marketing, not the publisher's description of their newsletter, and putting
 * it on our page would be reprinting a competitor's CTA as if the publisher
 * wrote it for us.
 */
function cleanDescription(raw) {
  if (!raw) return '';
  let d = String(raw).replace(/\s+/g, ' ').trim();
  // Anchored at the phrase and running to the END of the string, with `s` so a
  // period cannot stop it. The first version used `[^.]*?`, which failed on
  // every publication whose author has an initial — "Click to read
  // Cosmographia, by M. E. Rothwell, a Substack publication" kept the whole CTA
  // because the match could not cross the "M.". 19 of them shipped that way
  // until `catalog.test.ts` refused them.
  d = d.replace(/\s*Click to read\b.*$/is, '');
  d = d.replace(/\s*Subscribe (?:to|now)\b[^.]{0,80}?\bon Substack\b.*$/is, '');
  d = d.replace(/\s*Sign up (?:now )?to\b.*$/is, '');
  return d.trim();
}

/**
 * Does the description make a claim about reach that we cannot source?
 *
 * The publisher may write "join 18,000+ subscribers" on their own site; on OUR
 * page it becomes a number Nevarro is asserting about someone else's business,
 * with no date, no source and no way to check it. The brief's first hard limit
 * is exactly this. We do not edit the sentence out — rewriting a publisher's
 * own words is worse — so the row is dropped instead.
 *
 * Deliberately BROADER than the matching assertion in
 * `apps/web/tests/catalog.test.ts`, which is the independent oracle over the
 * emitted data. If this filter is ever loosened, that test still fails.
 */
/**
 * Is what is left actually a description?
 *
 * Some scraped meta descriptions are not prose at all — one row's is
 * "www.sevensecularsermons.org Twitter: @7secularsermons". Publishing that as
 * our description of someone's newsletter is worse than publishing nothing, so
 * a row that cannot clear this bar is dropped rather than shown.
 */
function isUsableDescription(d) {
  if (d.length < 40) return false;
  const words = d.split(/\s+/);
  if (words.length < 7) return false;
  // Mostly URLs, handles or emails => it is a contact block, not a description.
  const junk = words.filter((w) =>
    /^(https?:\/\/|www\.|@|\S+@\S+|\S+\.(com|org|net|io|co)\b)/i.test(w),
  );
  return junk.length / words.length < 0.34;
}

function makesAReachClaim(d) {
  return (
    /\b(?:hundreds of thousands|tens of thousands|thousands|millions?)\s+of\s+(?:readers|subscribers|people)\b/i.test(
      d,
    ) ||
    /\b[\d,.]+\s*(?:k|m|million|thousand)?\+?\s*(?:readers|subscribers|members)\b/i.test(d) ||
    /\b(?:join|trusted by|read by|loved by)\s+(?:over\s+|more than\s+)?[\d,.]/i.test(d) ||
    /\bmost[- ]read\b/i.test(d) ||
    /\b[\d,.]+\s*(?:k|m|million|thousand)\+?\s+(?:strong|and growing)\b/i.test(d)
  );
}

const seed = JSON.parse(readFileSync(SEED, 'utf8'));
const fingerprint = JSON.parse(readFileSync(FINGERPRINT, 'utf8'));
const citations = JSON.parse(readFileSync(CITATIONS, 'utf8'));

const verdictByDomain = new Map(fingerprint.rows.map((r) => [r.domain, r.verdict]));

/**
 * Verdicts that mean the signup URL did not resolve at all. We will not print a
 * link to a publisher's signup page that 404s — it is a broken claim about
 * someone else's business, and the publisher is the one it reflects on.
 *
 * HTTP_403 is deliberately NOT in this set. A 403 is a publisher defence
 * against our probe, not a dead URL: Morning Brew, Money Stuff, 1440 and four
 * others answer 403 to an automated GET and serve fine to a human.
 * `followups/locate-coverage-2026-09-04.md` makes the same distinction, and
 * classifies a defence "by failing a real attempt, never by detecting a script
 * tag".
 */
const DEAD = new Set(['HTTP_404', 'FETCH_FAILED']);

/** Directed citation edges, both ways — "who cites this" is as real as "who this cites". */
function relatedByCitation(domain) {
  const host = domain.split('/')[0];
  const out = Array.isArray(citations[host]) ? citations[host] : [];
  const inbound = Object.entries(citations)
    .filter(([citer, targets]) => citer !== '_comment' && Array.isArray(targets))
    .filter(([, targets]) => targets.includes(host))
    .map(([citer]) => citer);
  return [...new Set([...out, ...inbound])].filter((d) => d !== host).sort();
}

const bySlug = new Map();
const errors = [];

for (const row of seed) {
  const slug = slugify(row.name);
  if (!slug) errors.push(`"${row.name}" slugified to an empty string`);
  const clash = bySlug.get(slug);
  if (clash) {
    errors.push(`slug "${slug}" claimed by both "${clash.name}" and "${row.name}"`);
    continue;
  }

  const verdict = verdictByDomain.get(row.domain) ?? 'UNKNOWN';
  bySlug.set(slug, {
    slug,
    name: row.name,
    // Bare host for display. The three path-shaped rows keep the path in the
    // seed's `domain`; a reader does not want to see it.
    domain: row.domain.split('/')[0],
    signupUrl: row.signup_url,
    description: row.description,
    category: row.category,
    region: row.region,
    ...(row.author ? { author: row.author } : {}),
    ...(row.founded ? { founded: row.founded } : {}),
    /** Measured 2026-09-01 by services/search — see signup_fingerprint.json. */
    signupUrlResolves: !DEAD.has(verdict),
    signupUrlVerdict: verdict,
    relatedDomains: relatedByCitation(row.domain),
  });
}

/**
 * A seed description may carry the publisher's own marketing, which is harmless
 * in a ranking index and becomes OUR claim on an indexable page.
 *
 * This is a denylist, so it is a floor and not a proof — it catches the shapes
 * we have actually seen (a readership number, an unverifiable superlative about
 * reach) and it will not catch the next novel one. It exists so the two we found
 * cannot come back silently on the next sync, not so nobody has to read the
 * copy. `DESCRIPTION_OVERRIDES` in src/editorial.ts is where a flagged row gets
 * a publishable description and a written reason.
 */
/**
 * The distinction that matters is what the superlative attaches to.
 *
 * "the 5 best design links", "the best of Hacker News", "the world's most
 * important news" are claims about what the publication SELECTS — its editorial
 * stance, which is theirs to state and ours to quote. Nine seed rows read that
 * way and all of them are fine.
 *
 * "the world's most-read architecture magazine" is a claim about the
 * publication's own STANDING, and that is a fact we would be asserting without
 * a source. The first pass of this rule flagged both and would have forced an
 * override onto a row that never needed one — a guard that fires wrongly is a
 * guard someone eventually deletes.
 */
const PUBLICATION_NOUN = '(newsletter|magazine|publication|digest|blog|site|brief(?:ing)?)';
const UNSOURCED_CLAIM = [
  {
    pattern: /\b(hundreds of thousands|millions?) of (readers|subscribers)\b/i,
    kind: 'readership claim',
  },
  {
    pattern: /\b[\d,.]+\s*(k|m|million|thousand)?\+?\s*(readers|subscribers)\b/i,
    kind: 'readership claim',
  },
  { pattern: /\bmost[- ]read\b/i, kind: 'reach claim' },
  {
    pattern: new RegExp(
      `\\b(world'?s|nation'?s)\\s+(most popular|largest|biggest|number one|#\\s?1)\\b[^.]{0,40}\\b${PUBLICATION_NOUN}\\b`,
      'i',
    ),
    kind: 'reach claim',
  },
];

/**
 * Which slugs already have a publishable rewrite. Read out of the TypeScript
 * source by regex, because this is a plain .mjs build script and cannot import
 * a .ts module. That is fragile, so it fails loudly rather than quietly: a
 * parse that finds nothing would silently re-flag every already-handled row on
 * one hand, or — worse, if the check were inverted — wave a new one through.
 */
const editorialSource = readFileSync(join(PKG, 'src', 'editorial.ts'), 'utf8');
const overridesBlock = /export const DESCRIPTION_OVERRIDES[^=]*=\s*\{([\s\S]*?)\n\};/.exec(
  editorialSource,
);
if (!overridesBlock) {
  console.error(
    'sync-from-seed: could not find DESCRIPTION_OVERRIDES in src/editorial.ts. The guard ' +
      'below cannot tell a handled row from an unhandled one, so refusing to run.',
  );
  process.exit(1);
}
const overridden = new Set(
  [...overridesBlock[1].matchAll(/^\s{2}'?([a-z0-9-]+)'?:\s*\{/gm)].map((m) => m[1]),
);
for (const p of bySlug.values()) {
  for (const { pattern, kind } of UNSOURCED_CLAIM) {
    if (pattern.test(p.description) && !overridden.has(p.slug)) {
      errors.push(
        `"${p.slug}" description carries a ${kind} we cannot source: "${p.description}"\n` +
          `      Add a DESCRIPTION_OVERRIDES entry in src/editorial.ts with the publishable ` +
          `wording and the reason, or leave the row out.`,
      );
    }
  }
}

/**
 * Merge the crawled rows. The seed always wins: 11 domains appear in both, and
 * the curated row is the one a human checked.
 */
let crawledAdded = 0;
const crawlDropped = { noName: 0, badDescription: 0, reachClaim: 0, duplicate: 0, slugClash: 0 };
const seenDomains = new Set([...bySlug.values()].map((p) => p.domain));

for (const row of crawled.rows) {
  const host = String(row.domain || '').split('/')[0];
  if (!host) continue;
  if (seenDomains.has(host)) {
    crawlDropped.duplicate++;
    continue;
  }
  const name = (row.name || '').trim();
  if (!name) {
    crawlDropped.noName++;
    continue;
  }
  const description = cleanDescription(row.description);
  if (!isUsableDescription(description)) {
    crawlDropped.badDescription++;
    continue;
  }
  if (makesAReachClaim(description)) {
    crawlDropped.reachClaim++;
    continue;
  }
  const slug = slugify(name);
  if (!slug || bySlug.has(slug)) {
    crawlDropped.slugClash++;
    continue;
  }

  seenDomains.add(host);
  crawledAdded++;
  bySlug.set(slug, {
    slug,
    name,
    domain: host,
    // The crawler records where a newsletter LIVES, not a checked signup page.
    // The store synthesises `https://<domain>/`; we keep that shape but do not
    // pretend it was verified.
    signupUrl: `https://${host}/`,
    description,
    category: row.category && row.category !== 'uncategorized' ? row.category : 'uncategorized',
    region: 'Global',
    ...(row.author ? { author: String(row.author).trim() } : {}),
    // NOT measured, which is different from measured-and-dead. Nobody has
    // fetched these, so none of them is indexable — `isIndexable` requires a
    // resolving signup URL, and an unverified one is not that.
    signupUrlResolves: false,
    signupUrlVerdict: 'UNMEASURED',
    relatedDomains: relatedByCitation(host),
    discovered: true,
  });
}

if (errors.length > 0) {
  console.error(`sync-from-seed FAILED:\n  ${errors.join('\n  ')}`);
  process.exit(1);
}

const publications = [...bySlug.values()].sort((a, b) => a.slug.localeCompare(b.slug));
writeFileSync(
  OUT,
  JSON.stringify(
    {
      _comment:
        'GENERATED by packages/catalog/scripts/sync-from-seed.mjs. Do not hand-edit — ' +
        'editorial copy lives in src/editorial.ts, which this file never touches.',
      syncedFrom: 'services/search/data/seed_newsletters.json',
      count: publications.length,
      publications,
    },
    null,
    2,
  ) + '\n',
  'utf8',
);

const dead = publications.filter((p) => !p.signupUrlResolves);
// NOTE: run via `pnpm --filter @nevarro/catalog sync`, which pipes this file
// through prettier afterwards. JSON.stringify expands every short array onto
// its own lines and prettier collapses them again, so committing the raw output
// fails CI's `Lint + format check` for a file nobody hand-edited.
console.log(`wrote ${publications.length} publications -> ${OUT}`);
console.log(`  curated (seed):      ${publications.length - crawledAdded}`);
console.log(`  discovered (crawler): ${crawledAdded}  of ${crawled.rows.length} exported`);
console.log(`    dropped — already in the seed: ${crawlDropped.duplicate}`);
console.log(`    dropped — no name:             ${crawlDropped.noName}`);
console.log(`    dropped — unusable description:${crawlDropped.badDescription}`);
console.log(`    dropped — unsourceable reach claim: ${crawlDropped.reachClaim}`);
console.log(`    dropped — slug clash:          ${crawlDropped.slugClash}`);
const deadMeasured = dead.filter((p) => p.signupUrlVerdict !== 'UNMEASURED');
const unmeasured = dead.filter((p) => p.signupUrlVerdict === 'UNMEASURED');
console.log(`  signup URL resolves: ${publications.length - dead.length}`);
console.log(
  `  signup URL dead:     ${deadMeasured.length}  (${deadMeasured.map((p) => p.slug).join(', ')})`,
);
console.log(
  `  signup URL UNMEASURED: ${unmeasured.length}  (crawler rows; nobody has fetched these)`,
);
