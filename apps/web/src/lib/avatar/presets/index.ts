import type { AvatarCategory, PixelSprite } from '../pixel-art';
import { landmarks } from './landmarks';
import { robots } from './robots';
import { space } from './space';
import { animals } from './animals';
import { food } from './food';

export interface AvatarCategoryDef {
  id: AvatarCategory;
  /** Tab/section label shown in the picker. */
  label: string;
  sprites: PixelSprite[];
}

/** Ordered for the picker — most evocative first. */
export const AVATAR_CATEGORIES: AvatarCategoryDef[] = [
  { id: 'landmarks', label: 'Places', sprites: landmarks },
  { id: 'robots', label: 'Robots', sprites: robots },
  { id: 'space', label: 'Space', sprites: space },
  { id: 'animals', label: 'Animals', sprites: animals },
  { id: 'food', label: 'Food', sprites: food },
];

export const AVATAR_PRESETS: PixelSprite[] = AVATAR_CATEGORIES.flatMap((c) => c.sprites);

export function findPreset(id: string): PixelSprite | undefined {
  return AVATAR_PRESETS.find((p) => p.id === id);
}
