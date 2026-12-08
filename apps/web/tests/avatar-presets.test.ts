import { describe, expect, it } from 'vitest';
import { AVATAR_CATEGORIES, AVATAR_PRESETS, findPreset } from '../src/lib/avatar/presets';
import { validateSprite } from '../src/lib/avatar/pixel-art';

describe('avatar presets', () => {
  it('ships at least 50 well-formed presets with unique ids', () => {
    expect(AVATAR_PRESETS.length).toBeGreaterThanOrEqual(50);
    const ids = new Set<string>();
    for (const preset of AVATAR_PRESETS) {
      expect(validateSprite(preset)).toEqual([]);
      expect(ids.has(preset.id)).toBe(false);
      ids.add(preset.id);
    }
  });

  it('groups every preset under a category whose field matches', () => {
    for (const category of AVATAR_CATEGORIES) {
      expect(category.sprites.length).toBeGreaterThan(0);
      for (const sprite of category.sprites) {
        expect(sprite.category).toBe(category.id);
      }
    }
  });

  it('resolves presets by id', () => {
    const first = AVATAR_PRESETS[0]!;
    expect(findPreset(first.id)).toBe(first);
    expect(findPreset('does-not-exist')).toBeUndefined();
  });
});
