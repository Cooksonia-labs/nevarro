import { afterEach, describe, expect, it, vi } from 'vitest';
import { hasSeenSpaceIntro, markSpaceIntroSeen } from '../src/lib/home/space-intro-seen';

/**
 * The per-space gate for the first-run demos. Two things matter here and only
 * one of them is obvious: the keys must not bleed into each other, and blocked
 * storage must read as "already seen".
 */
describe('space-intro-seen', () => {
  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('starts unseen and records a visit', () => {
    expect(hasSeenSpaceIntro('money')).toBe(false);
    markSpaceIntroSeen('money');
    expect(hasSeenSpaceIntro('money')).toBe(true);
  });

  it('keys each space separately', () => {
    markSpaceIntroSeen('money');
    expect(hasSeenSpaceIntro('library')).toBe(false);
    expect(hasSeenSpaceIntro('intelligence')).toBe(false);
  });

  it('writes one key per space', () => {
    markSpaceIntroSeen('discover');
    expect(localStorage.getItem('nevarro:space:discover:intro-seen')).toBe('1');
  });

  // The branch that silently regresses. A reader whose storage throws must be
  // treated as having seen it — otherwise every space re-opens its modal on
  // every single visit, forever.
  it('fails closed when reading storage throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(hasSeenSpaceIntro('assistant')).toBe(true);
  });

  it('does not throw when writing to storage throws', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(() => markSpaceIntroSeen('assistant')).not.toThrow();
  });

  // Stacks shipped first and owns its own key; folding it in here would replay
  // a demo every existing reader has already dismissed.
  it('leaves the legacy stacks key alone', () => {
    markSpaceIntroSeen('stacks');
    expect(localStorage.getItem('nevarro:stacks:intro-seen')).toBeNull();
  });
});
