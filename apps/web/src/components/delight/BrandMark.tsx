import type { ComponentProps } from 'react';
import { Mark } from '@nevarro/ui';

import { usePixelEgg } from '../../lib/delight/pixel-egg';
import { PixelBrandMark } from './PixelBrandMark';

/**
 * Drop-in for `<Mark>` that pixelates with the `pixel` easter egg.
 *
 * Use this for the mark in app chrome; keep the plain `<Mark>`/`<Wordmark>` for
 * print, share, and marketing surfaces. The wordmark deliberately never
 * pixelates — "nevarro" set at a 12-block grid is unreadable mush rather than a
 * joke — and print output should stay vector regardless.
 */
export function BrandMark({ size = 32, className, ...rest }: ComponentProps<typeof Mark>) {
  const pixelated = usePixelEgg();
  if (!pixelated) return <Mark size={size} className={className} {...rest} />;

  const px = typeof size === 'number' ? size : parseFloat(size) || 32;
  // Carry a caller's test id across the swap; spreading it unconditionally would
  // pass `data-testid={undefined}` and strip the canvas's own default.
  const { 'data-testid': testId } = rest as { 'data-testid'?: string };
  return (
    <PixelBrandMark
      size={px}
      className={className}
      {...(testId ? { 'data-testid': testId } : {})}
    />
  );
}
