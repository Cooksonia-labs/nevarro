import { describe, expect, it } from 'vitest';
import { imageWidth } from '../src/services/image-size.js';

function png(width) {
  const buf = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.write('IHDR', 12, 'latin1');
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(width, 20);
  return buf;
}

/** @param {number[]} widths one directory entry per width */
function ico(widths) {
  const buf = Buffer.alloc(6 + widths.length * 16);
  buf.writeUInt16LE(0, 0);
  buf.writeUInt16LE(1, 2);
  buf.writeUInt16LE(widths.length, 4);
  widths.forEach((w, i) => {
    buf[6 + i * 16] = w === 256 ? 0 : w;
  });
  return buf;
}

function gif(width) {
  const buf = Buffer.alloc(10);
  buf.write('GIF89a', 0, 'latin1');
  buf.writeUInt16LE(width, 6);
  return buf;
}

/**
 * A JPEG with a JFIF APP0 segment ahead of the SOF0 frame header, so the reader
 * has to actually walk the segment chain rather than read a fixed offset.
 */
function jpeg(width, { marker = 0xc0 } = {}) {
  const app0 = Buffer.alloc(18);
  app0.writeUInt16BE(0xffe0, 0);
  app0.writeUInt16BE(16, 2);
  app0.write('JFIF', 4, 'latin1');

  const sof = Buffer.alloc(11);
  sof.writeUInt16BE(0xff00 | marker, 0);
  sof.writeUInt16BE(9, 2); // segment length
  sof[4] = 8; // sample precision
  sof.writeUInt16BE(width, 5); // height
  sof.writeUInt16BE(width, 7); // width
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app0, sof]);
}

describe('imageWidth', () => {
  it('reads a PNG width from IHDR', () => {
    expect(imageWidth(png(256))).toBe(256);
    expect(imageWidth(png(16))).toBe(16);
  });

  it('reads an ICO width from the directory', () => {
    expect(imageWidth(ico([32]))).toBe(32);
  });

  // An .ico is a container; a browser paints the largest frame, so that is the
  // resolution we should be ranking on.
  it('reports the largest frame in a multi-size ICO', () => {
    expect(imageWidth(ico([16, 128, 32]))).toBe(128);
  });

  // The width field is one byte, so 256 is encoded as 0.
  it('decodes the ICO 0-means-256 sentinel', () => {
    expect(imageWidth(ico([0]))).toBe(256);
    expect(imageWidth(ico([16, 0]))).toBe(256);
  });

  it('reads a GIF width from the logical screen descriptor', () => {
    expect(imageWidth(gif(48))).toBe(48);
  });

  // Google's favicon service returns JPEG for a real slice of domains.
  it('reads a JPEG width by walking the segment chain past APP0', () => {
    expect(imageWidth(jpeg(120))).toBe(120);
    expect(imageWidth(jpeg(16))).toBe(16);
  });

  // Progressive (0xc2) and other frame types are equally valid start-of-frame
  // markers; 0xc4 is a Huffman table sharing the range and must not be read.
  it('handles other start-of-frame markers but ignores non-frame ones', () => {
    expect(imageWidth(jpeg(64, { marker: 0xc2 }))).toBe(64);
    expect(imageWidth(jpeg(64, { marker: 0xc4 }))).toBeNull();
  });

  it('returns null for formats it cannot measure', () => {
    expect(imageWidth(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" />'))).toBeNull();
    expect(imageWidth(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBeNull();
  });

  // These buffers come straight off the network — a truncated or hostile
  // payload has to return null, never throw.
  it('survives empty, truncated, and malformed payloads', () => {
    const cases = [
      Buffer.alloc(0),
      Buffer.from([0x89, 0x50, 0x4e, 0x47]),
      png(128).subarray(0, 20),
      ico([32]).subarray(0, 10),
      Buffer.from([0x00, 0x00, 0x01, 0x00, 0xff, 0xff]),
      gif(48).subarray(0, 7),
    ];
    for (const buf of cases) {
      expect(() => imageWidth(buf)).not.toThrow();
      expect(imageWidth(buf)).toBeNull();
    }
  });

  it('treats a zero declared width as unmeasurable', () => {
    expect(imageWidth(png(0))).toBeNull();
    expect(imageWidth(gif(0))).toBeNull();
  });

  /**
   * WebP matters for *ranking*: candidates are ordered by width, so an
   * unmeasurable one can never win, and a real WebP mark of any size would lose
   * to a barely-passing 32px favicon.
   */
  describe('webp', () => {
    /** A RIFF/WEBP container wrapping one chunk's bytes. */
    function riff(fourcc, chunk) {
      const head = Buffer.alloc(12);
      head.write('RIFF', 0, 'latin1');
      head.writeUInt32LE(4 + 8 + chunk.length, 4);
      head.write('WEBP', 8, 'latin1');
      const tag = Buffer.alloc(8);
      tag.write(fourcc, 0, 'latin1');
      tag.writeUInt32LE(chunk.length, 4);
      return Buffer.concat([head, tag, chunk]);
    }

    /** Lossy: 3-byte frame tag, the 3-byte start code, then 14 bits of width. */
    function vp8(width) {
      const chunk = Buffer.alloc(12);
      Buffer.from([0x9d, 0x01, 0x2a]).copy(chunk, 3);
      chunk.writeUInt16LE(width & 0x3fff, 6);
      return riff('VP8 ', chunk);
    }

    /** Lossless: signature byte, then 14 bits of `width - 1`. */
    function vp8l(width) {
      const chunk = Buffer.alloc(10);
      chunk[0] = 0x2f;
      chunk.writeUInt32LE((width - 1) & 0x3fff, 1);
      return riff('VP8L', chunk);
    }

    /** Extended: flags + reserved, then a 24-bit `canvasWidth - 1`. */
    function vp8x(width) {
      const chunk = Buffer.alloc(10);
      const w = width - 1;
      chunk[4] = w & 0xff;
      chunk[5] = (w >> 8) & 0xff;
      chunk[6] = (w >> 16) & 0xff;
      return riff('VP8X', chunk);
    }

    it('reads the width of all three chunk types', () => {
      for (const width of [33, 128, 900, 2048]) {
        expect(imageWidth(vp8(width)), `VP8 ${width}`).toBe(width);
        expect(imageWidth(vp8l(width)), `VP8L ${width}`).toBe(width);
        expect(imageWidth(vp8x(width)), `VP8X ${width}`).toBe(width);
      }
    });

    it('rejects a RIFF container that is not WebP, and an unknown chunk', () => {
      const notWebp = vp8(128);
      notWebp.write('AVI ', 8, 'latin1');
      expect(imageWidth(notWebp)).toBeNull();
      expect(imageWidth(riff('XMP ', Buffer.alloc(20)))).toBeNull();
    });

    it('survives truncation without throwing', () => {
      for (const buf of [
        vp8(128).subarray(0, 20),
        vp8l(128).subarray(0, 14),
        Buffer.from('RIFF'),
      ]) {
        expect(() => imageWidth(buf)).not.toThrow();
        expect(imageWidth(buf)).toBeNull();
      }
    });

    // The buffers above are hand-built from the spec by the same person who wrote
    // the reader, so on their own they prove the two agree — not that either is
    // right. These come out of a real encoder.
    it('reads real encoder output, not just our own fixtures', async () => {
      const { default: sharp } = await import('sharp');
      const solid = (w) =>
        sharp({
          create: {
            width: w,
            height: w,
            channels: 4,
            background: { r: 10, g: 80, b: 200, alpha: 1 },
          },
        });
      for (const width of [33, 128, 900]) {
        expect(imageWidth(await solid(width).webp({ lossless: false }).toBuffer())).toBe(width);
        expect(imageWidth(await solid(width).webp({ lossless: true }).toBuffer())).toBe(width);
      }
    });
  });
});
