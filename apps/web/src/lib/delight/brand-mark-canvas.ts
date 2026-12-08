import { MARK_GEOMETRY } from '@nevarro/ui';

/**
 * Draw the Nevarro mark onto a `grid x grid` canvas context, for the `pixel`
 * easter egg.
 *
 * Uses `Path2D` on the exported geometry rather than serialising the `<Mark>`
 * SVG to a data URL and loading it as an image. Three reasons, in order of how
 * much they matter:
 *
 *  1. **It's synchronous.** An image would decode asynchronously, and the crunch
 *     animation re-renders the mark every 130ms — the decodes would land out of
 *     order behind the grid steps.
 *  2. **It can't taint the canvas.** The favicon path has to call `toDataURL`,
 *     which a tainted canvas refuses.
 *  3. No `XMLSerializer` round-trip, and no copy of the mark's geometry here.
 */

// Path2D construction is not free and the mark is redrawn on every crunch step,
// so parse each path once for the life of the tab.
const pathCache = new Map<string, Path2D>();

function pathFor(d: string): Path2D {
  let path = pathCache.get(d);
  if (!path) {
    path = new Path2D(d);
    pathCache.set(d, path);
  }
  return path;
}

/**
 * @returns false where the environment has no `Path2D` (jsdom), so callers can
 *   skip whatever they were going to do with the result.
 */
export function drawBrandMark(ctx: CanvasRenderingContext2D, grid: number): boolean {
  if (typeof Path2D === 'undefined') return false;

  ctx.save();
  // Kit coordinates -> the 48x48 viewBox -> the grid.
  ctx.scale(grid / MARK_GEOMETRY.viewBox, grid / MARK_GEOMETRY.viewBox);
  const { tx, ty, scale } = MARK_GEOMETRY.transform;
  ctx.translate(tx, ty);
  ctx.scale(scale, scale);

  for (const { d, fill } of MARK_GEOMETRY.paths) {
    ctx.fillStyle = fill;
    ctx.fill(pathFor(d));
  }
  ctx.restore();
  return true;
}
