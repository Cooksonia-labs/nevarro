import { useEffect, useRef } from 'react';

import { usePixelGrid } from '../../lib/delight/pixel-egg';
import {
  INK_THRESHOLD,
  backingSize,
  containRect,
  glyphMask,
  paintPixelated,
} from '../../lib/delight/pixel-paint';

interface PixelLogoProps {
  src: string;
  size: number;
  radius: number;
  onError: () => void;
}

/**
 * A newsletter's real logo, pixelated. Loads the image itself so it can report a
 * miss back to the caller — the proxy 404s when it has no usable mark, and the
 * caller then swaps in the (also pixelated) monogram.
 *
 * The canvas is never read back (`getImageData`/`toDataURL`), only drawn to and
 * displayed, so a cross-origin logo tainting it is harmless and no CORS headers
 * are required on the proxy.
 */
export function PixelLogo({ src, size, radius, onError }: PixelLogoProps) {
  const grid = usePixelGrid();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  // The load effect reads the grid at paint time rather than closing over it, so
  // an image that lands mid-crunch paints the current resolution.
  const gridRef = useRef(grid);
  gridRef.current = grid;

  // Loading is keyed on `src` alone, and repainting on `grid` alone. Merging the
  // two would re-run `new Image()` on every step of the crunch, and each step's
  // paint would then wait on an async `onload` — so rows would land on the new
  // resolution at slightly different moments and the whole list would flicker
  // through the animation instead of stepping down together.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    // jsdom has no 2D context, and a canvas-less browser shouldn't crash a row.
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let cancelled = false;
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => {
      if (cancelled) return;
      imageRef.current = image;
      paintImage(ctx, canvas.width, gridRef.current, image);
    };
    image.onerror = () => {
      if (!cancelled) onErrorRef.current();
    };
    image.src = src;

    return () => {
      cancelled = true;
      imageRef.current = null;
    };
  }, [src, size]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const image = imageRef.current;
    if (!canvas || !image) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    paintImage(ctx, canvas.width, grid, image);
  }, [grid, size]);

  const backing = backingSize(size);
  return (
    <canvas
      ref={canvasRef}
      width={backing}
      height={backing}
      aria-hidden="true"
      data-testid="pixel-mark"
      style={{ width: size, height: size, borderRadius: radius }}
      className="shrink-0 border border-[color:var(--n-200)]"
    />
  );
}

function paintImage(
  ctx: CanvasRenderingContext2D,
  backing: number,
  grid: number,
  image: HTMLImageElement,
): void {
  paintPixelated(ctx, backing, grid, (small) => {
    // No bed: the proxy already normalises each mark onto the right
    // background (its own brand colour, or one chosen for contrast), so a
    // mark that reaches us transparent is meant to sit on the page. Filling
    // white here would put back the white square the normaliser removes.
    const box = containRect(image.naturalWidth, image.naturalHeight, grid);
    small.drawImage(image, box.x, box.y, box.w, box.h);
  });
}

interface PixelMonogramProps {
  text: string;
  bg: string;
  fg: string;
  size: number;
  radius: number;
}

/**
 * The initials chip, pixelated — drawn as tiny type on the same grid so it
 * blocks up like an 8-bit font.
 *
 * Both mark types have to pixelate together: an inbox where real logos go retro
 * and fallback chips stay smooth reads as a bug, not an effect.
 */
export function PixelMonogram({ text, bg, fg, size, radius }: PixelMonogramProps) {
  const grid = usePixelGrid();
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    paintPixelated(ctx, canvas.width, grid, (small) => {
      small.fillStyle = bg;
      small.fillRect(0, 0, grid, grid);

      // Type at this size is mostly anti-aliasing, and averaging that into
      // blocks gives muddy grey letters. Render the glyphs to a transparent
      // layer and threshold their coverage instead, so every block is either
      // fully the ink colour or fully the background — crisp two-colour pixel
      // type.
      const mask = glyphMask(text, grid);
      if (!mask) return;
      small.fillStyle = fg;
      for (let y = 0; y < grid; y += 1) {
        for (let x = 0; x < grid; x += 1) {
          if (mask[y * grid + x]! >= INK_THRESHOLD) small.fillRect(x, y, 1, 1);
        }
      }
    });
  }, [text, bg, fg, size, grid]);

  const backing = backingSize(size);
  return (
    <canvas
      ref={canvasRef}
      width={backing}
      height={backing}
      aria-hidden="true"
      data-testid="pixel-mark"
      style={{ width: size, height: size, borderRadius: radius }}
      className="shrink-0"
    />
  );
}
