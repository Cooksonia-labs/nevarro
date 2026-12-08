import { describe, expect, it } from 'vitest';
import {
  deriveServiceState,
  hasPathForReader,
  isServed,
} from '../src/services/capability/service-state.js';
import type { CapabilityInput } from '../src/services/capability/service-state.js';

/**
 * The capability record's whole point is answering "what can we not serve".
 * `NewsletterSource.serviceState` is this function's output persisted, and the
 * live subscribe path calls the same function — so every disagreement between
 * the backlog and a real user's experience would originate here.
 *
 * Measured context these cases encode (2026-08-31, all 245 catalog rows):
 * 104 FULL, 48 THIN, 93 no feed; 64 have a handler, 181 do not; and 125 land in
 * NEEDS_RECIPE.
 */
const noRecipe: CapabilityInput['recipe'] = null;
const working: CapabilityInput['recipe'] = { enabled: true, requiresHuman: false, verified: true };
/** Derived but never proven by mail arriving. The common case after a sweep. */
const unverified: CapabilityInput['recipe'] = { enabled: true, requiresHuman: false };
const captcha: CapabilityInput['recipe'] = { enabled: true, requiresHuman: true };
const disabled: CapabilityInput['recipe'] = { enabled: false, requiresHuman: false };

describe('deriveServiceState', () => {
  it('a full-text feed serves the reader regardless of any recipe', () => {
    // Mirrors the existing `recordOnly = deliverableIssues > 0` short-circuit:
    // if we can already read everything, we do not hand a publisher an address.
    // This is why an Astral Codex Ten subscribe never attempts a signup.
    for (const recipe of [noRecipe, working, captcha, disabled]) {
      expect(deriveServiceState({ feedState: 'FULL', recipe })).toBe('SERVED_BY_FEED');
    }
  });

  it('a VERIFIED recipe serves a publication with no usable feed', () => {
    expect(deriveServiceState({ feedState: 'NONE', recipe: working })).toBe('SERVED_BY_SIGNUP');
    expect(deriveServiceState({ feedState: 'THIN', recipe: working })).toBe('SERVED_BY_SIGNUP');
    // A signup does not depend on the feed, so an unprobed publication with a
    // verified recipe is servable — not backlog.
    expect(deriveServiceState({ feedState: 'UNKNOWN', recipe: working })).toBe('SERVED_BY_SIGNUP');
  });

  it('an UNVERIFIED recipe promises the handoff, not the signup', () => {
    // The rule that stops one silent failure becoming one per publication.
    // A derived recipe is a guess: we still run it, but a reader is promised
    // only what we can prove. The existing Substack handler treats 2xx as
    // success and has never been observed delivering an edition — a generic
    // extractor must not inherit that and multiply it by 166.
    expect(deriveServiceState({ feedState: 'NONE', recipe: unverified })).toBe('ASSISTED');
    expect(deriveServiceState({ feedState: 'THIN', recipe: unverified })).toBe('ASSISTED');
    // Omitting `verified` must read as unverified, not as verified.
    expect(
      deriveServiceState({ feedState: 'NONE', recipe: { enabled: true, requiresHuman: false } }),
    ).toBe('ASSISTED');
  });

  it('a thin feed is NOT served', () => {
    // THIN is a headline and a link — median under 90s of reading. Counting it
    // as served is exactly how half the catalog looked fine while delivering
    // nothing worth reading.
    expect(deriveServiceState({ feedState: 'THIN', recipe: noRecipe })).toBe('NEEDS_RECIPE');
    expect(isServed(deriveServiceState({ feedState: 'THIN', recipe: noRecipe }))).toBe(false);
  });

  it('CAPTCHA is ASSISTED — a request for a human, not an impossibility', () => {
    // This used to be MANUAL, documented as "no amount of engineering removes
    // it". That was wrong. A CAPTCHA asks for a person, and rung 4 provides one:
    // the publisher's page opens with the reader's alias ready and they tick a
    // box. Ten seconds, not a dead end. Putting it in NEEDS_RECIPE would still
    // be wrong for the original reason — it is not buildable-away backlog.
    expect(deriveServiceState({ feedState: 'NONE', recipe: captcha })).toBe('ASSISTED');
    expect(deriveServiceState({ feedState: 'THIN', recipe: captcha })).toBe('ASSISTED');
  });

  it('a paid publication states that in its state', () => {
    // The handoff must show a price up front. The reader pays the publisher
    // directly; Nevarro never touches payment.
    expect(deriveServiceState({ feedState: 'NONE', recipe: captcha, paid: true })).toBe(
      'ASSISTED_PAID',
    );
    expect(deriveServiceState({ feedState: 'NONE', recipe: unverified, paid: true })).toBe(
      'ASSISTED_PAID',
    );
  });

  it('nothing with a recipe is ever a dead end', () => {
    // The product claim: the worst a reader meets is a page with their address
    // filled in. NEEDS_RECIPE is transient — derivation has not run yet.
    for (const recipe of [working, unverified, captcha]) {
      for (const feedState of ['UNKNOWN', 'NONE', 'THIN'] as const) {
        expect(hasPathForReader(deriveServiceState({ feedState, recipe }))).toBe(true);
      }
    }
    expect(hasPathForReader(deriveServiceState({ feedState: 'NONE', recipe: noRecipe }))).toBe(
      false,
    );
  });

  it('a disabled recipe counts as no recipe', () => {
    // An off switch that does not turn anything off is not an off switch.
    expect(deriveServiceState({ feedState: 'NONE', recipe: disabled })).toBe('NEEDS_RECIPE');
    expect(deriveServiceState({ feedState: 'THIN', recipe: disabled })).toBe('NEEDS_RECIPE');
  });

  it('UNKNOWN is not NONE', () => {
    // "Not probed" and "probed, and there is no feed" must not collapse: the
    // first is a gap in our knowledge, the second is a fact about the world.
    // Both land in NEEDS_RECIPE without a recipe, but only because a recipe is
    // what decides it — the feed state is not what made the call.
    expect(deriveServiceState({ feedState: 'UNKNOWN', recipe: noRecipe })).toBe('NEEDS_RECIPE');
    expect(deriveServiceState({ feedState: 'UNKNOWN', recipe: working })).toBe('SERVED_BY_SIGNUP');
  });

  it('every combination has exactly one defined answer', () => {
    // A truth table is worth being exhaustive about; a missing cell here is a
    // publication whose state depends on evaluation order.
    const states = ['UNKNOWN', 'NONE', 'THIN', 'FULL'] as const;
    const recipes = [noRecipe, working, unverified, captcha, disabled];
    const valid = new Set([
      'SERVED_BY_FEED',
      'SERVED_BY_SIGNUP',
      'NEEDS_RECIPE',
      'ASSISTED',
      'ASSISTED_PAID',
    ]);
    for (const feedState of states) {
      for (const recipe of recipes) {
        expect(valid.has(deriveServiceState({ feedState, recipe }))).toBe(true);
      }
    }
  });
});

describe('isServed', () => {
  it('separates "the reader gets something" from "it is our backlog"', () => {
    expect(isServed('SERVED_BY_FEED')).toBe(true);
    expect(isServed('SERVED_BY_SIGNUP')).toBe(true);
    // ASSISTED is not served — a human still has to act — it just is not work we
    // can queue. Callers conflate these two constantly.
    expect(isServed('ASSISTED')).toBe(false);
    expect(isServed('ASSISTED_PAID')).toBe(false);
    expect(isServed('NEEDS_RECIPE')).toBe(false);
  });
});

/**
 * The invariant the whole routing design exists to hold.
 *
 * `hasPathForReader` is exactly `state !== 'NEEDS_RECIPE'`, so "every
 * publication has a route a reader can finish" is precisely "nothing rests in
 * NEEDS_RECIPE". Before the `hasSignupUrl` rule, every one of the 237
 * catalogued publications derived NEEDS_RECIPE, because `signup_recipes` has
 * never been seeded in any environment — measured on production, all 21 source
 * rows sat at the column default.
 */
describe('every publication a reader can be shown has a route', () => {
  it('a signup url alone is a route, with no recipe at all', () => {
    // The case that was previously a dead end for the entire catalog.
    const state = deriveServiceState({ feedState: 'NONE', recipe: null, hasSignupUrl: true });
    expect(state).toBe('ASSISTED');
    expect(hasPathForReader(state)).toBe(true);
  });

  it('states the price when that route costs money', () => {
    const state = deriveServiceState({
      feedState: 'NONE',
      recipe: null,
      hasSignupUrl: true,
      paid: true,
    });
    expect(state).toBe('ASSISTED_PAID');
    expect(hasPathForReader(state)).toBe(true);
  });

  it('still says NEEDS_RECIPE when there is genuinely nowhere to send them', () => {
    // The gate has to stay narrow. If `hasSignupUrl` were assumed, this file
    // would pass while the backlog silently emptied itself.
    const state = deriveServiceState({ feedState: 'NONE', recipe: null, hasSignupUrl: false });
    expect(state).toBe('NEEDS_RECIPE');
    expect(hasPathForReader(state)).toBe(false);
  });

  it('treats an omitted hasSignupUrl as no url, not as one', () => {
    expect(deriveServiceState({ feedState: 'NONE', recipe: null })).toBe('NEEDS_RECIPE');
  });

  it('does not let a signup url outrank a full feed', () => {
    // A publication already delivering full text is served, not assisted; the
    // reader has nothing to do.
    expect(deriveServiceState({ feedState: 'FULL', recipe: null, hasSignupUrl: true })).toBe(
      'SERVED_BY_FEED',
    );
  });

  it('holds across every combination a live subscribe can produce', () => {
    // The exhaustive statement of the invariant. Anything with a feed, a
    // recipe, or a page we can open must have a route; only the genuinely
    // empty case may not.
    const feedStates = ['UNKNOWN', 'NONE', 'THIN', 'FULL'] as const;
    const dead: string[] = [];
    for (const feedState of feedStates) {
      for (const hasSignupUrl of [true, false]) {
        for (const paid of [true, false]) {
          const state = deriveServiceState({ feedState, recipe: null, hasSignupUrl, paid });
          const routeless = !hasPathForReader(state);
          const genuinelyEmpty = !hasSignupUrl && feedState !== 'FULL';
          if (routeless !== genuinelyEmpty) {
            dead.push(`feed=${feedState} signupUrl=${hasSignupUrl} paid=${paid} -> ${state}`);
          }
        }
      }
    }
    expect(dead).toEqual([]);
  });
});
