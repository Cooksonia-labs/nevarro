import sharp from 'sharp';
import { escapeText, monogramColors, monogramInitials } from '@nevarro/email';

/**
 * The initials chip, rasterised — the answer `/logo` gives an **email** when no
 * real mark exists.
 *
 * The web client handles a miss itself: `/logo` 404s, the `<img>`'s `onError`
 * fires and `NewsletterLogo` swaps in a coloured initials chip. A mail client
 * has no JavaScript, so it cannot do that swap. What it does instead is draw its
 * own broken-image glyph on top of the alt text — which is exactly the "this is
 * broken" impression the fallback exists to avoid, and it lands on the ~6% of
 * publications that have no icon anywhere (`followups/newsletter-logo-coverage.md`
 * records dbweekly.com and nodeweekly.com as permanently among them).
 *
 * So for that caller the miss is answered with a picture of the chip rather than
 * a 404. The colours come from the same `monogramColors` the app and the email
 * use, so a publication's chip is the same colour in all three places.
 *
 * 128px to match `normalizeLogo`'s output, so both answers to the same request
 * are the same size and the row cannot shift depending on which one it got.
 */
const SIZE = 128;

/**
 * Text is drawn by the SVG rasteriser, which needs a font present in the image.
 * If none is, the initials come out blank and the chip is a plain tinted square:
 * still deliberate-looking, still the right brand colour, never a broken glyph.
 * That is the intended floor, and `tests/logo-monogram.test.ts` asserts the good
 * case so a container that loses its fonts shows up as a failure rather than as
 * silently emptier chips.
 */
export async function renderMonogramPng(seed: string, name: string): Promise<Buffer> {
  const { bg, fg } = monogramColors(seed);
  const initials = escapeText(monogramInitials(name));
  const radius = Math.round(SIZE * 0.3);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">` +
    `<rect width="${SIZE}" height="${SIZE}" rx="${radius}" ry="${radius}" fill="${bg}"/>` +
    `<text x="50%" y="50%" dy="0.35em" text-anchor="middle" ` +
    `font-family="Helvetica,Arial,DejaVu Sans,sans-serif" font-size="${Math.round(SIZE * 0.36)}" ` +
    `font-weight="bold" fill="${fg}">${initials}</text>` +
    `</svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}
