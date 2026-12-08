import { useEffect, useRef, type CanvasHTMLAttributes } from 'react';

import { drawBrandMark } from '../../lib/delight/brand-mark-canvas';
import { usePixelGrid } from '../../lib/delight/pixel-egg';
import { backingSize, paintPixelated } from '../../lib/delight/pixel-paint';

type PixelBrandMarkProps = Omit<
  CanvasHTMLAttributes<HTMLCanvasElement>,
  'width' | 'height' | 'style'
> & { size?: number };

/**
 * The Nevarro mark, pixelated — the same two-step canvas pipeline the newsletter
 * marks use, so the app's own logo de-rezzes along with everything else. An
 * inbox where every sender goes blocky but the product's own mark stays crisp
 * looks like the effect is broken rather than deliberate.
 */
export function PixelBrandMark({ size = 32, className, ...rest }: PixelBrandMarkProps) {
  const grid = usePixelGrid();
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    // jsdom has no 2D context (and no Path2D — see drawBrandMark).
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    paintPixelated(ctx, canvas.width, grid, (small) => {
      drawBrandMark(small, grid);
    });
  }, [grid, size]);

  const backing = backingSize(size);
  return (
    <canvas
      ref={canvasRef}
      width={backing}
      height={backing}
      aria-hidden="true"
      data-testid="pixel-brand-mark"
      style={{ width: size, height: size }}
      className={className}
      {...rest}
    />
  );
}
