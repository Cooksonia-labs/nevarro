import sharp from 'sharp';

/**
 * Every mark is served at one size. The largest chip in the UI is 48 CSS px
 * (`MoneySpace`), so 128 covers a 2× display with room to spare while keeping
 * the payload small enough that a list of thirty rows stays cheap.
 */
const OUTPUT_SIZE = 128;

/**
 * Breathing room around a *free-standing* mark — one with no field colour of its
 * own, which would otherwise touch the chip's rounded edge. Marks that carry
 * their own field (a solid tile) get none: the field is the design, and insetting
 * it would just reintroduce the border we're removing.
 */
const FREE_STANDING_PAD = Math.round(OUTPUT_SIZE * 0.14);

/**
 * Alpha at or above which a pixel counts as part of the mark. Below it the pixel
 * is margin — either true transparency or a feathered edge.
 */
const OPAQUE_ALPHA = 128;

/**
 * How much of the mark's own box must be opaque before we treat it as having a
 * field of its own rather than being free-standing line art. Measured before the
 * margin is trimmed away — see `normalizeLogo`.
 *
 * A circular badge inscribed in its box covers ~78%, so this sits below that;
 * a bare glyph (The Verge's V, Platformer's tiles) covers well under half, so it
 * sits comfortably above those. Getting this wrong in the permissive direction
 * is the dangerous one — flooding the chip with a line-art logo's own ink colour
 * makes the mark vanish into its background.
 */
const FIELD_COVERAGE_MIN = 0.62;

/**
 * How much of the *opaque* area a single colour must account for before it is
 * the mark's field rather than just its most common ink. Bloomberg's disc is
 * ~70% of its own opaque area; a multi-colour icon never gets near this.
 */
const FIELD_DOMINANCE_MIN = 0.45;

/** Channel bucket width used to group near-identical pixels when voting. */
const QUANT = 24;

/**
 * A free-standing mark has no field of its own, so it inherits whatever the page
 * is — and the page is light or dark depending on the theme. Ink at either
 * extreme would disappear against one of them, so those marks get a bed that
 * guarantees contrast; only mid-luminance ink (a coloured glyph, which reads on
 * both) is left transparent to sit directly on the page.
 */
const INK_DARK_MAX = 70;
const INK_LIGHT_MIN = 205;

/** The two beds used to rescue a free-standing mark that would vanish. */
const LIGHT_BED: Field = { r: 255, g: 255, b: 255 };
const DARK_BED: Field = { r: 27, g: 29, b: 34 };

export interface NormalizedLogo {
  buf: Buffer;
  contentType: string;
  /**
   * The source had no opaque pixels at all — a fully transparent "icon". It
   * normalises into a transparent square, which the client paints as an **empty
   * bordered box**: the `<img>` loaded, so `onError` never fires and the initials
   * fallback never gets a chance. The caller treats this as a miss so the chip
   * falls back to something visible.
   */
  blank: boolean;
}

interface Field {
  r: number;
  g: number;
  b: number;
}

/**
 * How to bed a mark: the colour behind it (or `null` to stay transparent) and
 * whether it may run to the chip's edge.
 *
 * A mark that owns its field bleeds to the edge — the field *is* the design, and
 * insetting it just reintroduces the rim we're removing. A mark we've bedded
 * ourselves for contrast is inset, so it reads as a glyph on a chip rather than
 * a badly-cropped tile.
 */
interface Bed {
  field: Field | null;
  bleed: boolean;
  /** Pixels at or above `OPAQUE_ALPHA`. Zero means there is no mark here at all. */
  opaque: number;
}

/**
 * How the mark should be bedded.
 *
 * Favicons come two ways: a solid tile whose background is part of the brand
 * (Stratechery's orange, the NYT's white) and a shape floating on transparency
 * (Bloomberg's black disc). Painting the first onto a white chip leaves a pale
 * rim around the tile; painting the second onto a white chip leaves white
 * corners around the disc — which is the "you see the white" complaint. Both are
 * fixed by discovering the mark's own field and making the whole chip that
 * colour, so the mark reaches the chip's edge and the rim disappears.
 *
 * What's left — a genuinely free-standing glyph — only needs a bed when its ink
 * would vanish against one of the two themes.
 */
function detectBed(data: Buffer, width: number, height: number): Bed {
  const total = width * height;
  if (total === 0) return { field: null, bleed: false, opaque: 0 };

  const votes = new Map<number, { n: number; r: number; g: number; b: number }>();
  let opaque = 0;
  let lumaSum = 0;

  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3]!;
    if (a < OPAQUE_ALPHA) continue;
    opaque += 1;

    const r = data[i]!;
    const g = data[i + 1]!;
    const b = data[i + 2]!;
    lumaSum += 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const key =
      (Math.round(r / QUANT) << 16) | (Math.round(g / QUANT) << 8) | Math.round(b / QUANT);

    const bucket = votes.get(key);
    if (bucket) {
      bucket.n += 1;
      bucket.r += r;
      bucket.g += g;
      bucket.b += b;
    } else {
      votes.set(key, { n: 1, r, g, b });
    }
  }

  if (opaque === 0) return { field: null, bleed: false, opaque: 0 };

  let best: { n: number; r: number; g: number; b: number } | null = null;
  for (const bucket of votes.values()) {
    if (!best || bucket.n > best.n) best = bucket;
  }

  const ownsField =
    opaque / total >= FIELD_COVERAGE_MIN && !!best && best.n / opaque >= FIELD_DOMINANCE_MIN;

  if (ownsField && best) {
    // Average the bucket rather than using its quantised centre, so the chip is
    // the brand's exact colour and not a rounded approximation of it.
    return {
      field: {
        r: Math.round(best.r / best.n),
        g: Math.round(best.g / best.n),
        b: Math.round(best.b / best.n),
      },
      bleed: true,
      opaque,
    };
  }

  const luma = lumaSum / opaque;
  if (luma < INK_DARK_MAX) return { field: LIGHT_BED, bleed: false, opaque };
  if (luma > INK_LIGHT_MIN) return { field: DARK_BED, bleed: false, opaque };
  return { field: null, bleed: false, opaque };
}

/**
 * Strip the uniform margin around a mark, so it fills its chip instead of
 * floating in dead space.
 *
 * `trim` throws when an image is a single flat colour (there would be nothing
 * left) and can fail on payloads it can't fully decode — in both cases the
 * untrimmed image is a perfectly good input, so we fall back rather than losing
 * the logo entirely.
 */
async function trimmed(input: Buffer): Promise<Buffer> {
  try {
    return await sharp(input).trim({ threshold: 12 }).png().toBuffer();
  } catch {
    return input;
  }
}

/**
 * Turn a raw favicon into a uniform, chip-ready mark: margin trimmed off, the
 * mark's own field colour discovered and flooded to the edges, everything
 * emitted as one square PNG at a single size.
 *
 * Returns `null` when the payload can't be processed at all; the caller then
 * serves the original bytes rather than dropping a logo we successfully fetched.
 * Normalisation is a polish step, never a gate.
 */
export async function normalizeLogo(input: Buffer): Promise<NormalizedLogo | null> {
  try {
    // Bed the mark from the *untrimmed* image. Trimming crops to the mark's
    // bounding box, which makes any rectangular mark — a wordmark, a plain bar —
    // look like it covers 100% of its box and so "owns its field". Flooding the
    // chip with such a mark's own ink would paint it out entirely. The margin we
    // are about to crop is exactly the evidence that the mark is free-standing,
    // so the decision has to be made before it is thrown away.
    const { data, info } = await sharp(input)
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    if (!info.width || !info.height) return null;

    const { field, bleed, opaque } = detectBed(data, info.width, info.height);
    const cropped = await trimmed(input);
    const pad = bleed ? 0 : FREE_STANDING_PAD;
    const inner = OUTPUT_SIZE - pad * 2;

    const mark = await sharp(cropped)
      .resize(inner, inner, {
        fit: 'contain',
        background: { r: 0, g: 0, b: 0, alpha: 0 },
        // The sources top out around 256px, so most marks are downscales; `lanczos3`
        // keeps the edges of a wordmark legible where the default softens them.
        kernel: 'lanczos3',
      })
      .png()
      .toBuffer();

    const background = field ? { ...field, alpha: 1 } : { r: 0, g: 0, b: 0, alpha: 0 };

    const buf = await sharp({
      create: { width: OUTPUT_SIZE, height: OUTPUT_SIZE, channels: 4, background },
    })
      .composite([{ input: mark, top: pad, left: pad }])
      .png({ compressionLevel: 9 })
      .toBuffer();

    return { buf, contentType: 'image/png', blank: opaque === 0 };
  } catch {
    return null;
  }
}
