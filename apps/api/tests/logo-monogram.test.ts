import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { monogramColors } from '@nevarro/email';
import { renderMonogramPng } from '../src/services/logo-monogram.js';

/**
 * The rasterised initials chip `/logo?fallback=monogram` answers a miss with.
 *
 * These assert the two things that make it worth having over a 404: that it is a
 * real picture of the chip, and that the initials are actually *in* it. Text in
 * an SVG is drawn by the rasteriser against whatever fonts the image provides,
 * so "the initials rendered" is a property of the deployment and not of the
 * code — which is exactly why it is asserted here rather than assumed.
 */

async function colourCounts(buf: Buffer): Promise<{ size: string; counts: Map<string, number> }> {
  const { data, info } = await sharp(buf).raw().toBuffer({ resolveWithObject: true });
  const counts = new Map<string, number>();
  for (let i = 0; i < data.length; i += info.channels) {
    const key = `#${[data[i]!, data[i + 1]!, data[i + 2]!]
      .map((c) => c.toString(16).padStart(2, '0'))
      .join('')}`.toUpperCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return { size: `${info.width}x${info.height}`, counts };
}

describe('the monogram fallback', () => {
  it('is a 128px chip painted in the sender’s own tint', async () => {
    const { bg } = monogramColors('dbweekly.com');
    const { size, counts } = await colourCounts(
      await renderMonogramPng('dbweekly.com', 'DB Weekly'),
    );

    // Matches `normalizeLogo`'s output, so a row does not shift depending on
    // which of the two answers it got.
    expect(size).toBe('128x128');
    // The tint is the dominant colour — it is the chip's field.
    const dominant = [...counts].sort((a, b) => b[1] - a[1])[0]!;
    expect(dominant[0]).toBe(bg);
  });

  it('actually draws the initials, rather than a plain square', async () => {
    const { fg } = monogramColors('dbweekly.com');
    const { counts } = await colourCounts(await renderMonogramPng('dbweekly.com', 'DB Weekly'));

    // If the rasteriser has no font, the text silently renders as nothing and
    // the chip is a plain tinted square — legible, on-brand, and wrong. Counting
    // ink pixels is what tells those two apart; a "did it produce a PNG" check
    // cannot, which is how a fontless container would ship emptier chips unseen.
    const ink = counts.get(fg) ?? 0;
    expect(
      ink,
      `expected "DW" in ${fg}; got ${[...counts].length} distinct colours`,
    ).toBeGreaterThan(100);
  });

  it('gives different publications different chips', async () => {
    const [a, b] = await Promise.all([
      renderMonogramPng('dbweekly.com', 'DB Weekly'),
      renderMonogramPng('nodeweekly.com', 'Node Weekly'),
    ]);
    expect(a.equals(b)).toBe(false);
  });

  it('does not let a hostile sender name inject markup into the SVG', async () => {
    // `monogramInitials` already caps this at two characters, but those two are
    // still attacker-chosen and land inside an SVG document. A raw `<` would
    // make the rasteriser parse the rest as elements.
    await expect(renderMonogramPng('x.test', '<script>alert(1)</script>')).resolves.toBeInstanceOf(
      Buffer,
    );
  });
});
