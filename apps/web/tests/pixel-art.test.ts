import { describe, expect, it, vi } from 'vitest';
import {
  GRID_SIZE,
  spriteCells,
  spriteToPngDataUrl,
  spriteToSvg,
  spriteToSvgDataUrl,
  validateSprite,
  type PixelSprite,
} from '../src/lib/avatar/pixel-art';

const sample: PixelSprite = {
  id: 'test',
  name: 'Test',
  category: 'robots',
  bg: { from: '#000000', to: '#ffffff' },
  palette: { A: '#ff0000' },
  rows: Array.from({ length: GRID_SIZE }, (_, y) =>
    y === 0 ? 'A'.padEnd(GRID_SIZE, '.') : '.'.repeat(GRID_SIZE),
  ),
};

describe('pixel-art', () => {
  it('accepts a well-formed sprite', () => {
    expect(validateSprite(sample)).toEqual([]);
  });

  it('flags the wrong number of rows', () => {
    expect(validateSprite({ ...sample, rows: ['A'] }).length).toBeGreaterThan(0);
  });

  it('flags a char that is not in the palette', () => {
    const rows = sample.rows.map((r, i) => (i === 0 ? `AB${r.slice(2)}` : r));
    expect(validateSprite({ ...sample, rows }).join(' ')).toContain('not in the palette');
  });

  it('emits subject cells, excluding transparent and background', () => {
    expect(spriteCells(sample)).toEqual([{ x: 0, y: 0, fill: '#ff0000' }]);
  });

  it('builds an SVG with the background gradient and subject rects', () => {
    const svg = spriteToSvg(sample);
    expect(svg).toContain(`viewBox="0 0 ${GRID_SIZE} ${GRID_SIZE}"`);
    expect(svg).toContain('linearGradient');
    expect(svg).toContain('fill="#ff0000"');
  });

  it('encodes an SVG data URL', () => {
    expect(spriteToSvgDataUrl(sample)).toMatch(/^data:image\/svg\+xml,/);
  });

  describe('spriteToPngDataUrl', () => {
    it('rasterises to a PNG data URL accepted by the avatar endpoint', () => {
      const fillRect = vi.fn();
      const ctx = {
        fillStyle: '',
        fillRect,
        createLinearGradient: () => ({ addColorStop: vi.fn() }),
      };
      const getContext = vi
        .spyOn(HTMLCanvasElement.prototype, 'getContext')
        .mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
      const toDataURL = vi
        .spyOn(HTMLCanvasElement.prototype, 'toDataURL')
        .mockReturnValue('data:image/png;base64,AAAA');

      const url = spriteToPngDataUrl(sample, 64);
      expect(url).toMatch(/^data:image\/(png|jpeg|webp);base64,/);
      expect(fillRect).toHaveBeenCalled();

      getContext.mockRestore();
      toDataURL.mockRestore();
    });

    it('throws when a 2D context is unavailable', () => {
      const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
      expect(() => spriteToPngDataUrl(sample)).toThrow();
      getContext.mockRestore();
    });
  });
});
