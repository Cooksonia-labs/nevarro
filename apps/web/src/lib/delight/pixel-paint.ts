/**
 * The pixel-art canvas pipeline, shared by every mark the `pixel` egg touches:
 * newsletter logos, fallback monogram chips, the Nevarro mark, and the favicon.
 *
 * Extracted from `components/inbox/PixelMark.tsx` when the egg grew a
 * crunch-down animation — the grid used to be a module constant, and now the
 * store hands one in per frame.
 */

/**
 * Paint `draw` into a `grid x grid` offscreen canvas, then blow it up onto `ctx`
 * with smoothing off — the two-step is what makes real pixel art.
 *
 * Downscaling to the grid is what averages each block's colour (so brands keep
 * their identity); scaling that back up with `imageSmoothingEnabled = false`
 * gives hard nearest-neighbour edges. Doing it in one step would just produce a
 * smoothly-resized image.
 */
export function paintPixelated(
  ctx: CanvasRenderingContext2D,
  backing: number,
  grid: number,
  draw: (small: CanvasRenderingContext2D) => void,
): void {
  const offscreen = document.createElement('canvas');
  offscreen.width = grid;
  offscreen.height = grid;
  const small = offscreen.getContext('2d');
  if (!small) return;

  small.imageSmoothingEnabled = true;
  small.imageSmoothingQuality = 'high';
  draw(small);

  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, backing, backing);
  ctx.drawImage(offscreen, 0, 0, grid, grid, 0, 0, backing, backing);
}

/**
 * Backing-store size — exactly the CSS box in device pixels, so the canvas maps
 * 1:1 to the screen.
 *
 * This has to match precisely. Sizing the backing store to a "nicer" number (a
 * whole multiple of the grid, say) leaves the browser resampling the canvas to
 * fit its CSS box, and that resample is smooth — it quietly undoes the
 * nearest-neighbour upscale and hands back the blurry logo we were trying to
 * turn into pixel art. Uneven block widths at fractional DPRs are a far smaller
 * price than losing every hard edge.
 *
 * Independent of the grid on purpose: the crunch animation changes the grid
 * every 130ms, and resizing the backing store mid-animation would clear the
 * canvas and reflow the element.
 */
export function backingSize(size: number): number {
  const dpr = typeof window === 'undefined' ? 1 : (window.devicePixelRatio ?? 1);
  return Math.max(1, Math.round(size * dpr));
}

/**
 * Alpha above which a glyph's coverage of a block counts as ink. Tuned low
 * enough that thin strokes survive the threshold rather than dropping out.
 */
export const INK_THRESHOLD = 64;

/**
 * Per-block alpha coverage for `text` rendered on the grid, or null where
 * there's no 2D context (jsdom).
 *
 * Drawn on a transparent canvas so only the glyph's own coverage is measured —
 * the caller decides the two colours. Safe to read back: nothing cross-origin
 * ever touches this canvas, unlike the logo path.
 */
export function glyphMask(text: string, grid: number): Uint8ClampedArray | null {
  const layer = document.createElement('canvas');
  layer.width = grid;
  layer.height = grid;
  const ctx = layer.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#000000';
  ctx.font = `bold ${grid * 0.62}px ui-sans-serif, system-ui, -apple-system, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  // maxWidth squeezes two initials into the grid rather than clipping them.
  ctx.fillText(text, grid / 2, grid / 2 + grid / 24, grid - 1);

  const { data } = ctx.getImageData(0, 0, grid, grid);
  const alpha = new Uint8ClampedArray(grid * grid);
  for (let i = 0; i < alpha.length; i += 1) alpha[i] = data[i * 4 + 3]!;
  return alpha;
}

/** Fit `w x h` inside the grid without distorting it. */
export function containRect(w: number, h: number, grid: number) {
  if (!w || !h) return { x: 0, y: 0, w: grid, h: grid };
  const scale = Math.min(grid / w, grid / h);
  const drawW = w * scale;
  const drawH = h * scale;
  return { x: (grid - drawW) / 2, y: (grid - drawH) / 2, w: drawW, h: drawH };
}
