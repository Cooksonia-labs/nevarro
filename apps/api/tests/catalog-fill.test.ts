import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { indexSignupUrls, planSignupUrlFill } from '../src/services/sources/catalog-fill.js';
import { deriveServiceState, hasPathForReader } from '../src/services/capability/service-state.js';

/**
 * The fill that turns a routeless row into one with a route.
 *
 * `NewsletterSource.signupUrl` is the page we open for the reader with their
 * alias ready; without it `deriveServiceState` returns `NEEDS_RECIPE` and the
 * status modal has no handoff link, leaving a Close button — the only genuine
 * dead end the product has.
 *
 * Nothing copied it from the catalogue. `backfill-newsletter-sources.ts` sets it
 * only from stack items, so the rows it creates from existing *senders* got
 * none, and no other backfill wrote it. That is why all 21 production rows sat
 * at `NEEDS_RECIPE`, and why running the capability backfill alone would not
 * have moved them: the fact it needs was never there.
 */

const CATALOG = fileURLToPath(
  new URL('../../../services/search/data/seed_newsletters.json', import.meta.url),
);
const entries: Array<{ domain?: string; signup_url?: string }> = JSON.parse(
  readFileSync(CATALOG, 'utf8'),
);

describe('indexSignupUrls', () => {
  it('indexes the real catalogue, every entry', () => {
    const urls = indexSignupUrls(entries);
    // Not `> 0`: a partial index would still fill *something* and look like it
    // worked while leaving most rows routeless.
    expect(urls.size).toBe(entries.length);
  });

  it('lowercases the domain, because source rows are stored lowercased', () => {
    const urls = indexSignupUrls([{ domain: 'Example.COM', signup_url: 'https://example.com/s' }]);
    expect(urls.get('example.com')).toBe('https://example.com/s');
  });

  it('skips an entry with a blank URL rather than mapping it to one', () => {
    // An empty string satisfies a `null` check downstream and would write a URL
    // that opens nothing — worse than leaving the row honestly routeless,
    // because the modal would offer a button that goes nowhere.
    const urls = indexSignupUrls([
      { domain: 'blank.com', signup_url: '   ' },
      { domain: 'missing.com' },
    ]);
    expect(urls.size).toBe(0);
  });
});

describe('planSignupUrlFill', () => {
  const urls = indexSignupUrls([
    { domain: 'known.com', signup_url: 'https://known.com/subscribe' },
  ]);

  it('fills a row the catalogue can answer for', () => {
    const plan = planSignupUrlFill(urls, [{ id: 's1', domain: 'known.com' }]);
    expect(plan.fillable).toEqual([
      { id: 's1', domain: 'known.com', signupUrl: 'https://known.com/subscribe' },
    ]);
    expect(plan.unknown).toEqual([]);
  });

  it('names the rows it cannot answer for instead of dropping them', () => {
    // These are the only rows still a dead end afterwards. Silently discarding
    // them would make the run read as "everything handled".
    const plan = planSignupUrlFill(urls, [{ id: 's2', domain: 'stranger.com' }]);
    expect(plan.fillable).toEqual([]);
    expect(plan.unknown).toEqual([{ id: 's2', domain: 'stranger.com' }]);
  });

  it('matches case-insensitively, both sides', () => {
    const plan = planSignupUrlFill(urls, [{ id: 's3', domain: 'KNOWN.com' }]);
    expect(plan.fillable).toHaveLength(1);
  });
});

describe('what the fill is for', () => {
  const worstCase = { feedState: 'NONE' as const, recipe: null };

  it('turns a dead end into a route', () => {
    // The whole point, stated as the before and after. Nothing else in this
    // file matters if this pair does not hold.
    const before = deriveServiceState({ ...worstCase, hasSignupUrl: false });
    expect(hasPathForReader(before)).toBe(false);

    const [filled] = planSignupUrlFill(
      indexSignupUrls([{ domain: 'known.com', signup_url: 'https://known.com/subscribe' }]),
      [{ id: 's1', domain: 'known.com' }],
    ).fillable;

    const after = deriveServiceState({ ...worstCase, hasSignupUrl: Boolean(filled?.signupUrl) });
    expect(hasPathForReader(after)).toBe(true);
    expect(after).toBe('ASSISTED');
  });

  it('would give every catalogued publication a route', () => {
    // Each catalogue domain, as if it were a routeless source row.
    const rows = entries
      .filter((e) => e.domain)
      .map((e, i) => ({ id: `s${i}`, domain: e.domain! }));
    const plan = planSignupUrlFill(indexSignupUrls(entries), rows);

    expect(plan.unknown).toEqual([]);
    expect(plan.fillable).toHaveLength(rows.length);
  });
});
