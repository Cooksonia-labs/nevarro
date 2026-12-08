import { describe, expect, it } from 'vitest';
import { PRIMARY_SPACES, ALL_SPACES, spaceById } from '../src/components/home/spaces';

/**
 * Stacks earns a place in the rail.
 *
 * The feature shipped split across two spaces — the stacks you make and save sat
 * inside Library, the community shelf inside Discover — which left no single
 * place to go for it. These guard the rail entry that fixes that, and the
 * ordering that puts it next to Library rather than at the end.
 */
describe('the Stacks space', () => {
  it('is a primary rail space', () => {
    expect(PRIMARY_SPACES.map((s) => s.id)).toContain('stacks');
  });

  it('sits directly after Library in the rail', () => {
    const ids = PRIMARY_SPACES.map((s) => s.id);
    expect(ids.indexOf('stacks')).toBe(ids.indexOf('library') + 1);
  });

  it('carries a label, glyph and blurb like every other space', () => {
    const stacks = spaceById('stacks');
    expect(stacks.label).toBe('Stacks');
    expect(stacks.Icon).toBeTruthy();
    expect(stacks.blurb.length).toBeGreaterThan(0);
  });

  it('keeps Settings pinned last so the rail foot is unchanged', () => {
    expect(ALL_SPACES[ALL_SPACES.length - 1]!.id).toBe('settings');
  });
});
