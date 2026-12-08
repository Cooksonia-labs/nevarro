import { drawBrandMark } from './brand-mark-canvas';
import { setFaviconOverride } from './favicon';
import { paintPixelated } from './pixel-paint';

/**
 * The tab icon, pixelated, while the `pixel` easter egg is on — so the joke
 * follows the app out to the browser chrome instead of stopping at the viewport
 * edge.
 */
const SIZE = 32;

/**
 * The same resting grid the in-page marks use, so the tab icon is quantised to
 * the same resolution as everything else the egg touches.
 *
 * A coarser grid was tried first, on the theory that 8 blocks divide 32px into
 * clean 4px cells where 12 leaves ragged 2.67px ones. Rendering both settled it:
 * at 8 the folded-paper "N" loses its diagonal and reads as a blue smudge. The
 * uneven cell widths are the same trade `backingSize` already makes for
 * fractional DPRs — far cheaper than losing the mark.
 */
const FAVICON_GRID = 12;

/** favicon.svg's light bed, so the swap doesn't change the icon's field. */
const BED = '#f8fafc';

export function setPixelFavicon(): void {
  if (typeof document === 'undefined') return;

  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) return; // jsdom / canvas-less: leave the favicon alone

  let drew = false;
  paintPixelated(ctx, SIZE, FAVICON_GRID, (small) => {
    // Unlike the in-page mark, this one gets an opaque bed: a transparent
    // favicon lands on whatever the browser's tab strip happens to be, and the
    // navy fold shadows disappear against a dark one. The static light bed
    // matches what favicon.svg does — a PNG can't carry its dark-mode media
    // query across the swap anyway.
    small.fillStyle = BED;
    small.fillRect(0, 0, FAVICON_GRID, FAVICON_GRID);
    drew = drawBrandMark(small, FAVICON_GRID);
  });
  if (!drew) return; // no Path2D — a bare bed would just be a pale square

  try {
    setFaviconOverride(canvas.toDataURL('image/png'));
  } catch {
    // Tainted or unimplemented toDataURL — pure delight, so skip it silently.
  }
}

export function clearPixelFavicon(): void {
  setFaviconOverride(null);
}
