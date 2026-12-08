/**
 * Nevarro logo — Mark and Wordmark (folded-paper "N" monogram).
 *
 * Mark: an "N" built from folded paper — two vivid-blue stems joined by a
 * deep-blue diagonal, with navy fold shadows where the diagonal creases and
 * an ice-blue dog-ear on the upper-right corner. Colors come from the vivid
 * brand tokens (`--brand-blue` / `--brand-blue-deep` / `--brand-navy` /
 * `--brand-ice`) with hex fallbacks so the mark renders correctly outside
 * the app (email, favicons, OG images) too. The mark is the ONLY place
 * those vivid colors are used — interactive UI uses the AA-safe `accent`
 * token.
 *
 * Wordmark: geometric sans "nevarro" in `currentColor` (inherits the slate
 * ink) with the double-r picked out in brand blue, so the lockup recolors
 * with the surrounding text in both themes.
 *
 * The monogram paths (kit-native 245x220 grid + the 48x48 transform) are the
 * single source of truth for the mark; they are mirrored verbatim in
 * apps/web/public/favicon.svg and scripts/gen-brand-assets.mjs — keep those
 * in sync when this changes.
 */

import type { SVGProps } from 'react';

type LogoProps = Omit<SVGProps<SVGSVGElement>, 'children'> & {
  size?: number | string;
  title?: string;
};

const BLUE = 'var(--brand-blue, #0061FF)';
const BLUE_DEEP = 'var(--brand-blue-deep, #0052D9)';
const NAVY = 'var(--brand-navy, #0A2540)';
const ICE = 'var(--brand-ice, #BFD9FF)';

// Folded-paper "N" in the brand kit's native coordinates (x 45-200, y 25-195),
// fitted into the 48x48 box by MARK_TRANSFORM (2px vertical padding).
const N_LEFT = 'M 45,25 L 95,25 L 95,195 L 45,195 Z';
const N_DIAGONAL = 'M 95,25 L 95,95 L 150,195 L 150,125 Z';
const N_RIGHT = 'M 150,25 L 172,25 L 200,53 L 200,195 L 150,195 Z';
const FOLD_TOP = 'M 95,25 L 95,95 L 116,78 Z';
const FOLD_BOTTOM = 'M 150,195 L 150,125 L 129,142 Z';
const DOG_EAR = 'M 172,25 L 200,53 L 172,53 Z';
const MARK_TRANSFORM = 'translate(-7.71 -4.47) scale(0.2588)';

/**
 * The mark as plain data, for consumers that have to redraw it somewhere an SVG
 * can't go — a `<canvas>`, say (`Path2D` takes these `d` strings verbatim).
 *
 * Exported rather than left private so those consumers don't hand-copy the
 * geometry: it is already mirrored in three places (this file,
 * apps/web/public/favicon.svg, scripts/gen-brand-assets.mjs) and a fourth copy
 * living in app code would be the one nobody remembers to update.
 *
 * Fills are the literal hex fallbacks, not the `var(--brand-*)` forms, since a
 * canvas can't resolve a CSS variable — the same trade favicon.svg already
 * makes. `MarkGlyph` below still renders the token forms.
 */
export const MARK_GEOMETRY = {
  /** Both sides of the square viewBox these coordinates are fitted into. */
  viewBox: 48,
  /** Mirrors MARK_TRANSFORM: kit-native coordinates into the 48x48 box. */
  transform: { tx: -7.71, ty: -4.47, scale: 0.2588 },
  paths: [
    { d: N_LEFT, fill: '#0061FF' },
    { d: N_DIAGONAL, fill: '#0052D9' },
    { d: N_RIGHT, fill: '#0061FF' },
    { d: FOLD_TOP, fill: '#0A2540' },
    { d: FOLD_BOTTOM, fill: '#0A2540' },
    { d: DOG_EAR, fill: '#BFD9FF' },
  ],
} as const;

const GLYPH_FILLS = [BLUE, BLUE_DEEP, BLUE, NAVY, NAVY, ICE];

function MarkGlyph() {
  return (
    <g transform={MARK_TRANSFORM}>
      {MARK_GEOMETRY.paths.map((path, i) => (
        <path key={path.d} d={path.d} fill={GLYPH_FILLS[i]} />
      ))}
    </g>
  );
}

export function Mark({ size = 32, title, className, ...rest }: LogoProps) {
  const px = typeof size === 'number' ? `${size}px` : size;
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 48 48"
      width={px}
      height={px}
      aria-hidden={title ? undefined : true}
      role={title ? 'img' : undefined}
      className={className}
      {...rest}
    >
      {title ? <title>{title}</title> : null}
      <MarkGlyph />
    </svg>
  );
}

export function Wordmark({ size = 32, title, className, ...rest }: LogoProps) {
  const h = typeof size === 'number' ? size : parseFloat(size);
  const px = `${h}px`;
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 178 48"
      height={px}
      fill="currentColor"
      aria-label={title ?? 'Nevarro'}
      role="img"
      className={className}
      {...rest}
    >
      {title ? <title>{title}</title> : null}
      <MarkGlyph />
      <text
        x="56"
        y="34"
        fontFamily='"Inter", system-ui, -apple-system, "Segoe UI", sans-serif'
        fontSize="30"
        fontWeight="700"
        letterSpacing="-1"
      >
        neva
        <tspan fill={BLUE}>rr</tspan>o
      </text>
    </svg>
  );
}

export const Logo = { Mark, Wordmark };
