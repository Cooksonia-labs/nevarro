/**
 * Tiny pixel-art engine for the "Nevarro originals" preset avatars.
 *
 * A sprite is authored as a square grid of single characters (one per cell),
 * where each non-`.` char maps to a palette colour and `.` is transparent.
 * The subject sits on a solid or vertical-gradient background that fills the
 * whole square (the avatar is clipped to a circle in the UI).
 *
 * Two renderers share the same geometry so thumbnails and the saved image
 * line up exactly:
 *  - `spriteToSvg*` is a pure string builder — crisp, cheap, and unit-testable
 *    under jsdom. Used for every on-screen thumbnail.
 *  - `spriteToPngDataUrl` rasterises via <canvas>. The avatar endpoint only
 *    accepts png/jpeg/webp data URLs, so this is what we actually persist.
 */

export type AvatarCategory = 'landmarks' | 'robots' | 'space' | 'animals' | 'food';

/** Solid colour, or a vertical two-stop gradient (top -> bottom). */
export type SpriteBackground = string | { from: string; to: string };

export interface PixelSprite {
  id: string;
  name: string;
  category: AvatarCategory;
  bg: SpriteBackground;
  /** Maps each non-`.` char used in `rows` to a fill colour. */
  palette: Record<string, string>;
  /** `GRID_SIZE` rows of `GRID_SIZE` chars each; `.` = transparent. */
  rows: string[];
}

export const GRID_SIZE = 24;
const TRANSPARENT = '.';

interface Cell {
  x: number;
  y: number;
  fill: string;
}

/** Subject cells in grid units (0..GRID_SIZE), background excluded. */
export function spriteCells(sprite: PixelSprite): Cell[] {
  const cells: Cell[] = [];
  for (let y = 0; y < sprite.rows.length; y++) {
    const row = sprite.rows[y]!;
    for (let x = 0; x < row.length; x++) {
      const ch = row[x]!;
      if (ch === TRANSPARENT) continue;
      const fill = sprite.palette[ch];
      if (fill) cells.push({ x, y, fill });
    }
  }
  return cells;
}

/**
 * Returns a list of problems with a sprite, or an empty array when it is
 * well-formed. Exported so the catalog can be guarded in tests.
 */
export function validateSprite(sprite: PixelSprite): string[] {
  const errors: string[] = [];
  if (sprite.rows.length !== GRID_SIZE) {
    errors.push(`${sprite.id}: expected ${GRID_SIZE} rows, got ${sprite.rows.length}`);
  }
  sprite.rows.forEach((row, i) => {
    if (row.length !== GRID_SIZE) {
      errors.push(`${sprite.id}: row ${i} is ${row.length} chars, expected ${GRID_SIZE}`);
    }
    for (const ch of row) {
      if (ch !== TRANSPARENT && !sprite.palette[ch]) {
        errors.push(`${sprite.id}: char "${ch}" in row ${i} is not in the palette`);
      }
    }
  });
  return errors;
}

function gradientId(sprite: PixelSprite): string {
  return `g-${sprite.id}`;
}

function backgroundMarkup(sprite: PixelSprite): { def: string; fill: string } {
  if (typeof sprite.bg === 'string') return { def: '', fill: sprite.bg };
  const id = gradientId(sprite);
  const def =
    `<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1">` +
    `<stop offset="0" stop-color="${sprite.bg.from}"/>` +
    `<stop offset="1" stop-color="${sprite.bg.to}"/>` +
    `</linearGradient></defs>`;
  return { def, fill: `url(#${id})` };
}

/** Pure SVG string at a `viewBox` of the grid; size is applied by the caller. */
export function spriteToSvg(sprite: PixelSprite): string {
  const { def, fill } = backgroundMarkup(sprite);
  const rects = spriteCells(sprite)
    .map((c) => `<rect x="${c.x}" y="${c.y}" width="1" height="1" fill="${c.fill}"/>`)
    .join('');
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${GRID_SIZE} ${GRID_SIZE}" ` +
    `shape-rendering="crispEdges">${def}` +
    `<rect x="0" y="0" width="${GRID_SIZE}" height="${GRID_SIZE}" fill="${fill}"/>` +
    `${rects}</svg>`
  );
}

/** SVG as a data URL for use in `<img src>`. Resolution-independent. */
export function spriteToSvgDataUrl(sprite: PixelSprite): string {
  return `data:image/svg+xml,${encodeURIComponent(spriteToSvg(sprite))}`;
}

/**
 * Rasterises the sprite to a PNG data URL via <canvas>. Background is drawn
 * smoothly; subject cells are integer rects so they stay crisp. Throws when a
 * 2D context isn't available (e.g. jsdom), so callers can surface an error.
 */
export function spriteToPngDataUrl(sprite: PixelSprite, pxSize = 128): string {
  const canvas = document.createElement('canvas');
  canvas.width = pxSize;
  canvas.height = pxSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Image processing is unavailable in this browser.');

  if (typeof sprite.bg === 'string') {
    ctx.fillStyle = sprite.bg;
  } else {
    const grad = ctx.createLinearGradient(0, 0, 0, pxSize);
    grad.addColorStop(0, sprite.bg.from);
    grad.addColorStop(1, sprite.bg.to);
    ctx.fillStyle = grad;
  }
  ctx.fillRect(0, 0, pxSize, pxSize);

  const cell = pxSize / GRID_SIZE;
  for (const c of spriteCells(sprite)) {
    ctx.fillStyle = c.fill;
    // Round to whole pixels and overlap by the rounding error so seams between
    // adjacent same-colour cells never show a hairline gap.
    const x = Math.round(c.x * cell);
    const y = Math.round(c.y * cell);
    const w = Math.round((c.x + 1) * cell) - x;
    const h = Math.round((c.y + 1) * cell) - y;
    ctx.fillRect(x, y, w, h);
  }
  return canvas.toDataURL('image/png');
}
