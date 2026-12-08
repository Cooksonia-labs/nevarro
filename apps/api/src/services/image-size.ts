/**
 * Decoded pixel width of an icon payload, or `null` when it isn't a format we
 * can measure.
 *
 * This exists to *rank* candidate logos from competing icon services. The same
 * newsletter is routinely served as a 16px `.ico` by one service and a 256px
 * PNG by another, and a 32px mark upscaled into a 48px avatar slot on a retina
 * screen is visibly grainy — so we need to know which candidate is actually the
 * bigger image before we pick one.
 *
 * Deliberately dependency-free: we only need the width, only for the three
 * formats the icon services actually return, and pulling in an image decoder to
 * read six bytes would be absurd. Every reader is bounds-checked — these buffers
 * come off the network, so a truncated or hostile payload must return `null`
 * rather than throw.
 */
export function imageWidth(buf: Buffer): number | null {
  return pngWidth(buf) ?? icoWidth(buf) ?? gifWidth(buf) ?? jpegWidth(buf) ?? webpWidth(buf);
}

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** PNG: 8-byte signature, then the IHDR chunk carries width as a BE uint32. */
function pngWidth(buf: Buffer): number | null {
  if (buf.length < 24 || !buf.subarray(0, 8).equals(PNG_MAGIC)) return null;
  if (buf.subarray(12, 16).toString('latin1') !== 'IHDR') return null;
  return buf.readUInt32BE(16) || null;
}

/**
 * ICO: a 6-byte header (`0x0000`, type, image count) followed by 16-byte
 * directory entries whose first byte is the width — with `0` meaning 256, since
 * the field is a single byte. An `.ico` is a *container*, so we report the
 * largest frame: that's the one a browser will pick to paint at our sizes.
 */
function icoWidth(buf: Buffer): number | null {
  if (buf.length < 6) return null;
  if (buf.readUInt16LE(0) !== 0) return null;
  const type = buf.readUInt16LE(2);
  if (type !== 1 && type !== 2) return null;

  const count = buf.readUInt16LE(4);
  if (count === 0 || buf.length < 6 + count * 16) return null;

  let widest = 0;
  for (let i = 0; i < count; i += 1) {
    const raw = buf[6 + i * 16]!;
    widest = Math.max(widest, raw === 0 ? 256 : raw);
  }
  return widest || null;
}

/**
 * Markers that start a frame — their payload carries the real dimensions.
 * `0xc4` (Huffman tables), `0xc8` (JPEG extensions), and `0xcc` (arithmetic
 * coding conditioning) share the range but are not frame headers.
 */
function isStartOfFrame(marker: number): boolean {
  return marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
}

/**
 * JPEG: walk the segment chain to the start-of-frame header, which carries
 * height then width as BE uint16s after a one-byte sample precision.
 *
 * Google's favicon service returns JPEG for a real slice of domains, so without
 * this the size floor silently wouldn't apply to them.
 */
function jpegWidth(buf: Buffer): number | null {
  if (buf.length < 4 || buf.readUInt16BE(0) !== 0xffd8) return null;

  let offset = 2;
  while (offset + 4 <= buf.length) {
    if (buf[offset] !== 0xff) return null; // desynced from the segment chain
    const marker = buf[offset + 1]!;

    // Padding bytes, and standalone markers that carry no length field.
    if (marker === 0xff) {
      offset += 1;
      continue;
    }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) return null; // end of image / entropy data

    const length = buf.readUInt16BE(offset + 2);
    if (length < 2) return null;
    if (isStartOfFrame(marker)) {
      if (offset + 9 > buf.length) return null;
      return buf.readUInt16BE(offset + 7) || null;
    }
    offset += 2 + length;
  }
  return null;
}

/**
 * WebP: a RIFF container (`RIFF....WEBP`) holding one of three chunk types, each
 * of which stores width differently. `VP8L` and `VP8X` store it minus one, so
 * those `+ 1`s are the format, not an off-by-one.
 *
 * Added because candidates are ranked by width and an unmeasurable one cannot
 * win: a real WebP mark of any size would lose to a barely-passing 32px favicon.
 * Verified against `sharp`-encoded VP8 and VP8L rather than only the synthetic
 * buffers in the test — a hand-rolled fixture and a hand-rolled reader can share
 * the same misreading of a format and agree with each other all the way to green.
 *
 * Worth recording because it was checked and is the opposite of what it looks
 * like: **Substack is not the reason this is here.** Their Cloudinary `f_auto`
 * URLs return WebP only to a client that lists `image/webp`, and `/logo` sends
 * `Accept: image/*` — so a Substack publisher logo arrives as a progressive JPEG,
 * which `jpegWidth` already measured correctly (confirmed live: 900×900). SVG
 * stays unmeasurable by design; the floor-ranking in `fetchFromSource` is what
 * stops that from costing a real mark.
 */
function webpWidth(buf: Buffer): number | null {
  if (buf.length < 30) return null;
  if (buf.subarray(0, 4).toString('latin1') !== 'RIFF') return null;
  if (buf.subarray(8, 12).toString('latin1') !== 'WEBP') return null;

  const chunk = buf.subarray(12, 16).toString('latin1');

  // Lossy: a VP8 bitstream, width in the 10 bits after the start code.
  if (chunk === 'VP8 ') return buf.readUInt16LE(26) & 0x3fff || null;

  // Lossless: 14 bits of width straddling the first two bytes after the marker.
  if (chunk === 'VP8L') {
    const bits = buf.readUInt32LE(21);
    return (bits & 0x3fff) + 1 || null;
  }

  // Extended: a 24-bit canvas width, stored minus one.
  if (chunk === 'VP8X') {
    return (buf[24]! | (buf[25]! << 8) | (buf[26]! << 16)) + 1 || null;
  }

  return null;
}

/** GIF: `GIF87a`/`GIF89a`, then logical screen width as an LE uint16. */
function gifWidth(buf: Buffer): number | null {
  if (buf.length < 10) return null;
  const magic = buf.subarray(0, 6).toString('latin1');
  if (magic !== 'GIF87a' && magic !== 'GIF89a') return null;
  return buf.readUInt16LE(6) || null;
}
