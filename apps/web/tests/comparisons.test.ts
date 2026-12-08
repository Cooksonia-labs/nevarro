import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  COMPARISONS,
  UNPROVEN_CLAIMS,
  comparisonPath,
  PRICING_STALE_AFTER_DAYS,
  pricingIsStale,
  quotesAPrice,
  visibleRows,
} from '../src/pages/compare/comparisons';
import { ALL_PRERENDER_ROUTES, SITEMAP_ROUTES } from '../src/lib/public-meta';
import { publications } from '@nevarro/catalog';

/**
 * WHY THIS FILE EXISTS
 * ────────────────────
 * A comparison page is the only thing on this site that makes claims about a
 * company that is watching. An inaccurate one is the kind of thing a competitor
 * corrects publicly, and that correction outranks you — so the cost of getting
 * it wrong is not a bad page, it is a bad page plus a rebuttal ranking above it.
 *
 * The types make an unknown unrepresentable. These assertions cover the parts a
 * type cannot: that we did not quietly write an advert, and that the page still
 * says when it was checked.
 */

/** Roughly today. A comparison checked long ago is a comparison going stale. */
const STALE_AFTER_DAYS = 180;

describe('competitor comparisons', () => {
  it('has some, and each is pre-rendered and in the sitemap', () => {
    expect(COMPARISONS.length).toBeGreaterThan(0);
    const routed = new Set(ALL_PRERENDER_ROUTES.map((r) => r.path));
    const inSitemap = new Set(SITEMAP_ROUTES.map((r) => r.path));
    for (const c of COMPARISONS) {
      expect(routed.has(comparisonPath(c.slug)), `${c.slug} is not pre-rendered`).toBe(true);
      expect(inSitemap.has(comparisonPath(c.slug)), `${c.slug} is not in the sitemap`).toBe(true);
    }
  });

  it('contains no unknowns', () => {
    // "A feature table containing a ? means the research was not done." There
    // is no way to express one in the type, so this catches the prose version.
    const UNKNOWN = /^\s*[?—–-]\s*$|\bunknown\b|\bnot sure\b|\bTBD\b|\bTBC\b|\bunclear\b/i;
    for (const c of COMPARISONS) {
      for (const row of c.rows) {
        expect(row.nevarro, `${c.slug}/${row.label} Nevarro cell is an unknown`).not.toMatch(
          UNKNOWN,
        );
        expect(row.them, `${c.slug}/${row.label} competitor cell is an unknown`).not.toMatch(
          UNKNOWN,
        );
        expect(row.nevarro.length, `${c.slug}/${row.label} Nevarro cell is empty`).toBeGreaterThan(
          3,
        );
        expect(row.them.length, `${c.slug}/${row.label} competitor cell is empty`).toBeGreaterThan(
          3,
        );
      }
    }
  });

  it('says where the competitor wins', () => {
    // The rule that keeps this a comparison rather than an advertisement. A
    // page where we win every row is one nobody believes, including the
    // competitor's lawyers.
    for (const c of COMPARISONS) {
      const theirs = c.rows.filter((r) => r.winner === 'them');
      expect(
        theirs.length,
        `${c.slug} does not concede a single row. Either the research is shallow or the page is an advert.`,
      ).toBeGreaterThan(0);

      // And the verdict has to name a real reason to choose them, not a
      // backhanded one.
      expect(c.verdictThem.length, `${c.slug} has no "pick them if" case`).toBeGreaterThan(60);
      expect(c.verdictThem.toLowerCase()).toContain(c.competitor.toLowerCase());
    }
  });

  it('records when it was checked, and is not stale', () => {
    for (const c of COMPARISONS) {
      expect(c.checkedOn, `${c.slug} checkedOn is not a date`).toMatch(/^\d{4}-\d{2}-\d{2}$/);

      const age = (Date.now() - Date.parse(c.checkedOn)) / 86_400_000;
      expect(
        age,
        `${c.slug} was checked ${Math.round(age)} days ago — re-verify or unpublish`,
      ).toBeLessThan(STALE_AFTER_DAYS);
      // Checked in the future means someone typed a date rather than checking.
      expect(age, `${c.slug} has a checkedOn in the future`).toBeGreaterThan(-1);
    }
  });

  it('backs every claim it makes about Nevarro', () => {
    // C2. A false claim about our own product is worse than one about a
    // competitor's — it is the one a new user finds within a day, after they
    // have already trusted us.
    for (const c of COMPARISONS) {
      for (const r of c.rows) {
        expect(r.nevarroEvidence, `${c.slug}/${r.label} has no evidence`).toBeTruthy();
        expect(
          r.nevarroEvidence.basis.length,
          `${c.slug}/${r.label} has a stub basis — a status without a basis is just an assertion`,
        ).toBeGreaterThan(60);
      }
    }
  });

  it('states the limitation on every row it calls PARTIAL', () => {
    // PARTIAL means "works, with a limitation" — so the reader has to be told
    // what the limitation IS. A PARTIAL row whose cell reads like an unqualified
    // win is the over-claim this classification exists to prevent.
    // Price is not the only way a feature can be partial, so these phrasings
    // are deliberately not all plan-shaped: a limitation can be the voice, the
    // range of formats, or a feature being switched off.
    //
    // The plan-shaped phrasings used to carry the weight here, and most of them
    // were saying something false: "not reachable" / "no account can reach it"
    // described Pro-marked features as withheld when `PLAN_ENFORCEMENT` is
    // pinned false, so nothing is withheld by plan at all during the beta. The
    // honest hedge for those rows is now "marked Pro" — it names the future
    // paywall without claiming a present one. "withdrawn" covers the separate
    // case of a built feature deliberately flagged off (reading aloud, behind
    // `READER_LISTEN_ENABLED` since 2026-10-09), which is a real limitation and
    // the one this row had previously mistaken for Pro-gating.
    const hedges =
      /not reachable|cannot (currently )?be bought|cannot buy|no account can reach|sits on the Pro plan|marked Pro|withdrawn|Pro-only|unlimited on Pro|built-in voice|no synthesised voice|newsletters only/i;
    for (const c of COMPARISONS) {
      for (const r of c.rows) {
        if (r.nevarroEvidence.status !== 'PARTIAL') continue;
        expect(
          hedges.test(r.nevarro),
          `${c.slug}/${r.label} is PARTIAL but its cell states no limitation`,
        ).toBe(true);
      }
    }
    // Guard the guard: if nothing is PARTIAL this rule checks nothing.
    const partials = COMPARISONS.flatMap((c) => c.rows).filter(
      (r) => r.nevarroEvidence.status === 'PARTIAL',
    );
    expect(partials.length, 'no PARTIAL rows — is this rule still exercised?').toBeGreaterThan(0);
  });

  it('claims nothing it has recorded as unproven', () => {
    // The type has no 'UNPROVEN' status, so one cannot be attached to a row.
    // This catches the other direction: the phrase appearing in copy without a
    // status to hang it on.
    //
    // Scanned ONLY where we speak for ourselves — the `nevarro` cells and
    // `verdictUs`. The first version of this also read `them`, `intro` and
    // `note`, and failed on two honest lines: "Meco ships real mobile apps.
    // Nevarro's are in development and are not in any store." A phrase can be
    // forbidden as OUR claim and still be the right words for describing a
    // competitor, or for denying we have the thing. A denylist cannot tell those
    // apart; scoping it to our own cells can.
    const rendered = COMPARISONS.flatMap((c) => [c.verdictUs, ...c.rows.map((r) => r.nevarro)])
      .join(' ')
      .toLowerCase();

    expect(
      UNPROVEN_CLAIMS.length,
      'nothing recorded as unproven — has the list been emptied?',
    ).toBeGreaterThan(0);
    for (const { claim } of UNPROVEN_CLAIMS) {
      expect(rendered, `an unproven claim appears in our own copy: "${claim}"`).not.toContain(
        claim.toLowerCase(),
      );
    }
    // Every entry has to say WHY, or the list becomes a denylist nobody can audit.
    for (const u of UNPROVEN_CLAIMS) expect(u.why.length).toBeGreaterThan(40);
  });

  it('cites where every claim was read', () => {
    for (const c of COMPARISONS) {
      expect(c.sources.length, `${c.slug} cites no sources`).toBeGreaterThan(0);
      for (const s of c.sources) {
        expect(s.url, `${c.slug} source is not an absolute URL`).toMatch(/^https:\/\//);
      }
    }
  });

  it('states what it could not compare rather than guessing', () => {
    // Dropping a row is the correct outcome when a fact cannot be established.
    // Recording WHICH row and why is what stops the next person re-deriving it,
    // and tells a competitor exactly what to send us if we got the scope wrong.
    for (const c of COMPARISONS) {
      for (const d of c.droppedRows) {
        expect(d.why.length, `${c.slug} drops "${d.label}" with no reason`).toBeGreaterThan(40);
      }
    }
  });

  describe('pricing is withdrawn once the check has lapsed', () => {
    // The test above fails CI at the same threshold, which stops a REBUILD
    // shipping a stale page. It does nothing about HTML already deployed —
    // bytes on a disk do not re-run tests. These cover the half that reaches
    // the reader, and they are written to fail if the suppression stops
    // suppressing: a gate that cannot go red is not a gate.
    const DAY = 86_400_000;
    const asOf = (checkedOn: string, daysLater: number) => Date.parse(checkedOn) + daysLater * DAY;

    it('keeps every row while the check is current', () => {
      for (const c of COMPARISONS) {
        const rows = visibleRows(c, asOf(c.checkedOn, PRICING_STALE_AFTER_DAYS - 1));
        expect(rows.length, `${c.slug} dropped rows while still in date`).toBe(c.rows.length);
        expect(pricingIsStale(c.checkedOn, asOf(c.checkedOn, PRICING_STALE_AFTER_DAYS - 1))).toBe(
          false,
        );
      }
    });

    it('drops every priced row the day after it lapses', () => {
      for (const c of COMPARISONS) {
        const when = asOf(c.checkedOn, PRICING_STALE_AFTER_DAYS + 1);
        expect(pricingIsStale(c.checkedOn, when)).toBe(true);

        const rows = visibleRows(c, when);
        for (const row of rows) {
          expect(
            quotesAPrice(row),
            `${c.slug}/${row.label} still quotes a price after the check lapsed`,
          ).toBe(false);
        }
      }
    });

    it('actually removes something — the suppression is not a no-op', () => {
      // Without this, everything above would pass just as happily against a set
      // of tables that never quoted a price in the first place.
      //
      // Asserted across the set rather than per page, because a page having no
      // priced row is a legitimate outcome, not a bug: nevarro-vs-matter ships
      // without one on purpose — Matter publishes no pricing page and its App
      // Store SKU list contradicts itself, so the figure was omitted rather
      // than guessed. Requiring one everywhere would pressure a future author
      // into inventing exactly the number this page refuses to state.
      const pagesWithAPrice = COMPARISONS.filter((c) => c.rows.some(quotesAPrice));
      expect(
        pagesWithAPrice.length,
        'no comparison quotes a price at all, so the staleness gate proves nothing',
      ).toBeGreaterThan(0);

      for (const c of pagesWithAPrice) {
        expect(
          visibleRows(c, asOf(c.checkedOn, PRICING_STALE_AFTER_DAYS + 1)).length,
          `${c.slug} quotes a price but loses no rows once the check lapses`,
        ).toBeLessThan(c.rows.length);
      }
    });

    it('leaves a page that quotes no price completely alone', () => {
      // The other half of the above: suppression keyed on prices must not
      // quietly eat rows from a page that never had one.
      for (const c of COMPARISONS.filter((c) => !c.rows.some(quotesAPrice))) {
        expect(
          visibleRows(c, asOf(c.checkedOn, PRICING_STALE_AFTER_DAYS + 1)).length,
          `${c.slug} quotes no price yet lost rows to the pricing gate`,
        ).toBe(c.rows.length);
      }
    });

    it('leaves the feature comparison standing', () => {
      // Withdrawing pricing must not blank the page — features rot far more
      // slowly, and a page with no rows left is one we should have unpublished.
      for (const c of COMPARISONS) {
        const rows = visibleRows(c, asOf(c.checkedOn, PRICING_STALE_AFTER_DAYS + 365));
        expect(rows.length, `${c.slug} has nothing left once pricing is withdrawn`).toBeGreaterThan(
          1,
        );
      }
    });

    it('catches a price quoted outside a row labelled Price', () => {
      // Feedly's newsletter row quotes the Pro+ tier because that IS the row's
      // point. A suppression keyed on the label would leave it behind.
      expect(quotesAPrice({ label: 'x', nevarro: 'free', them: '$12/month', winner: 'them' })).toBe(
        true,
      );
      expect(
        quotesAPrice({ label: 'x', nevarro: 'Web only.', them: 'Web and mobile.', winner: 'them' }),
      ).toBe(false);
    });
  });

  it('makes no claim about a competitor that we have no basis for', () => {
    // Pricing and privacy are the two that cause real trouble. A price in a
    // competitor cell has to be traceable to a cited source, so require at
    // least one source whenever a price appears.
    const PRICE = /\$\s?\d/;
    for (const c of COMPARISONS) {
      const pricedRows = c.rows.filter((r) => PRICE.test(r.them));
      if (pricedRows.length > 0) {
        expect(c.sources.length, `${c.slug} quotes a price with no source`).toBeGreaterThan(0);
      }
      for (const row of c.rows) {
        expect(row.them, `${c.slug}/${row.label} disparages rather than describes`).not.toMatch(
          /\b(worse|bad|terrible|scam|rip.?off|useless)\b/i,
        );
      }
    }
  });

  /**
   * These pages claimed "237 publications" for days after the catalogue reached
   * 575. `sync-from-seed.mjs` published the crawler's rows in #576; four
   * hand-written sentences quoting the old figure stayed behind, on four
   * indexable pages, understating the product by 338.
   *
   * followups/comparison-page-maintenance.md had predicted exactly this — it
   * lists "Catalogue is 237 publications" alongside "what would falsify it: a
   * sync-from-seed.mjs run". The prediction was right and nothing enforced it,
   * so this is the enforcement.
   *
   * The rule is not "say 575". It is "do not write the number down at all" —
   * derive it from `publications.length`. A literal is a claim that goes stale
   * without telling anyone, in the one place on the site where a wrong number is
   * most likely to be corrected in public by the competitor it is aimed at.
   */
  it('never hard-codes a catalogue size — checked in the SOURCE, not the value', () => {
    // This has to read the file. At runtime a derived count and a typed literal
    // are the same string: `${CATALOG_SIZE} publications` has already become
    // "575 publications" by the time a test can see it, so scanning the
    // evaluated objects flags the correct code and the broken code alike. (It
    // did exactly that on the first attempt.) Only the source text distinguishes
    // "interpolated" from "typed".
    // `process.cwd()` is apps/web under vitest — same resolution the badge
    // guard uses (tests/no-publisher-badge.test.ts).
    const src = readFileSync(join(process.cwd(), 'src/pages/compare/comparisons.ts'), 'utf8');

    // Strip comments first: the block above this test, and the one in
    // comparisons.ts, both quote "237 publications" while explaining the rule.
    // A guard that fails on its own explanation gets deleted by the next person.
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

    // Guard the guard: if the strip ate the file, everything below matches
    // nothing and passes for the wrong reason.
    expect(code).toContain('COMPARISONS');
    expect(code.length).toBeGreaterThan(5000);

    // A digit immediately before "publication" is a typed catalogue size.
    // Deliberately not a search for "237": the next stale number is a different
    // one, and the rule is "do not write it down", not "do not write 237".
    const typed = [...code.matchAll(/(\d[\d,]*)\s+publications?/gi)].map((m) => m[1]);
    expect(
      typed,
      `comparisons.ts types a catalogue size (${typed.join(', ')}). Interpolate ` +
        'CATALOG_SIZE instead — a literal here went stale at 237 while the catalogue reached 575.',
    ).toEqual([]);

    // Non-vacuity: the interpolation must actually be present, or this passes
    // just as happily against a file that stopped mentioning the catalogue.
    expect(
      code,
      'no interpolated catalogue size left in comparisons.ts — did the copy change?',
    ).toContain('${CATALOG_SIZE} publications');
    expect(publications.length).toBeGreaterThan(100);
  });
});
