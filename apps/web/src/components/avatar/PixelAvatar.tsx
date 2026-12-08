import { useMemo } from 'react';
import { spriteToSvgDataUrl, type PixelSprite } from '../../lib/avatar/pixel-art';

/**
 * Renders a preset sprite as a decorative <img>. Uses the resolution-
 * independent SVG so thumbnails stay crisp at any size; the saved avatar is a
 * PNG produced separately (the avatar endpoint only accepts raster data URLs).
 */
export function PixelAvatar({
  sprite,
  size = 64,
  className,
}: {
  sprite: PixelSprite;
  size?: number;
  className?: string;
}) {
  const src = useMemo(() => spriteToSvgDataUrl(sprite), [sprite]);
  return (
    <img
      src={src}
      alt=""
      aria-hidden
      width={size}
      height={size}
      draggable={false}
      className={className}
      style={{ imageRendering: 'pixelated' }}
    />
  );
}
