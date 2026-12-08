import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { normalizeLogo } from '../src/services/logo-normalize.js';

/** A `size` square of one solid colour — a favicon that owns its field. */
function tile(size, { r, g, b }) {
  return sharp({
    create: { width: size, height: size, channels: 4, background: { r, g, b, alpha: 1 } },
  })
    .png()
    .toBuffer();
}

/**
 * A filled disc of `ink` inscribed in a transparent square — the shape
 * Bloomberg's favicon takes, and the case that used to leave white corners.
 */
function disc(size, ink) {
  const radius = size / 2;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">
    <circle cx="${radius}" cy="${radius}" r="${radius}" fill="${ink}"/></svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

/** A small glyph floating in a mostly-transparent square — free-standing line art. */
function glyph(size, ink) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">
    <rect x="${size * 0.4}" y="${size * 0.15}" width="${size * 0.2}" height="${size * 0.7}" fill="${ink}"/></svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

/** Colour of the output's corner — the chip's field as the user sees it. */
async function corner(buf) {
  const { data } = await sharp(buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { r: data[0], g: data[1], b: data[2], a: data[3] };
}

describe('normalizeLogo', () => {
  it('emits one square PNG size for every input', async () => {
    const out = await normalizeLogo(await tile(64, { r: 255, g: 152, b: 0 }));
    expect(out?.contentType).toBe('image/png');
    const meta = await sharp(out.buf).metadata();
    expect(meta.width).toBe(128);
    expect(meta.height).toBe(128);
  });

  it('floods a brand that owns its field to the chip edge', async () => {
    const out = await normalizeLogo(await tile(64, { r: 255, g: 152, b: 0 }));
    const px = await corner(out.buf);
    expect(px.a).toBe(255);
    // Within a rounding step of the brand's orange, not a white rim.
    expect(Math.abs(px.r - 255)).toBeLessThan(8);
    expect(Math.abs(px.g - 152)).toBeLessThan(8);
    expect(Math.abs(px.b - 0)).toBeLessThan(8);
  });

  it('gives a dark disc on transparency its own colour, not white corners', async () => {
    const out = await normalizeLogo(await disc(64, '#000000'));
    const px = await corner(out.buf);
    // The regression this guards: a black mark used to sit on a white chip, so
    // the corners around the disc read as white.
    expect(px.a).toBe(255);
    expect(px.r).toBeLessThan(40);
    expect(px.g).toBeLessThan(40);
    expect(px.b).toBeLessThan(40);
  });

  it('leaves a mid-luminance free-standing glyph transparent', async () => {
    // A saturated red reads against both the light and the dark theme, so the
    // mark should sit on the page rather than carry a box.
    const out = await normalizeLogo(await glyph(64, '#e5484d'));
    const px = await corner(out.buf);
    expect(px.a).toBe(0);
  });

  it('beds near-black line art on light so it cannot vanish on the dark theme', async () => {
    const out = await normalizeLogo(await glyph(64, '#0a0a0a'));
    const px = await corner(out.buf);
    expect(px.a).toBe(255);
    expect(px.r).toBeGreaterThan(230);
  });

  it('beds near-white line art on dark so it cannot vanish on the light theme', async () => {
    const out = await normalizeLogo(await glyph(64, '#fdfdfd'));
    const px = await corner(out.buf);
    expect(px.a).toBe(255);
    expect(px.r).toBeLessThan(60);
  });

  it('returns null for a payload it cannot decode, so the caller serves the original', async () => {
    expect(await normalizeLogo(Buffer.from('not an image'))).toBeNull();
  });

  // A fully transparent "icon" is the one failure the client cannot see: the
  // <img> loads, so `onError` never fires, and the user gets an empty bordered
  // box instead of the initials chip. Flagging it lets the route 404 instead.
  it('flags an icon with no opaque pixels as blank', async () => {
    const empty = await sharp({
      create: { width: 64, height: 64, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
    })
      .png()
      .toBuffer();

    expect((await normalizeLogo(empty))?.blank).toBe(true);
  });

  it('does not flag a real mark as blank', async () => {
    expect((await normalizeLogo(await disc(64, '#1b1d22')))?.blank).toBe(false);
  });
});
