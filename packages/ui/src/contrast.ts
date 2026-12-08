/**
 * WCAG 2.1 contrast utilities + the Nevarro token contrast audit.
 *
 * This is the machine-checkable half of Task 4.14 step 4 ("every
 * text/background combination >= 4.5:1, or 3:1 for large text").
 * The pairs below are the *real* foreground/background token
 * combinations the app paints, in both light and dark mode. The
 * companion test (apps/web/tests/contrast.test.ts) asserts each pair
 * against the threshold its usage demands and turns any regression
 * (a body-text pair dropping below AA) into a red bar.
 *
 * Color is tokens-only — see tokens.ts. Nothing here hardcodes a hex
 * that isn't already a published token value.
 */

import { tokens, type NeutralStep } from './tokens';

type Mode = 'light' | 'dark';

/** WCAG contrast thresholds. */
export const AA_NORMAL = 4.5;
export const AA_LARGE = 3; // >= 18.66px bold, or >= 24px regular; also UI/graphics.

/** Parse `#RRGGBB` (or `#RGB`) into 0-255 channels. */
export function parseHex(hex: string): [number, number, number] {
  const h = hex.trim().replace(/^#/, '');
  const full = h.length === 3 ? h.replace(/(.)/g, '$1$1') : h;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) {
    throw new Error(`Not a 6-digit hex color: ${hex}`);
  }
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
  ];
}

/** Relative luminance of an sRGB color per WCAG 2.1. */
export function relativeLuminance(hex: string): number {
  const channel = (c: number): number => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = parseHex(hex);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** Contrast ratio between two colors, 1..21. Order-independent. */
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const [hi, lo] = la >= lb ? [la, lb] : [lb, la];
  // WCAG contrast offset is 0.05 (distinct from the 0.055 used when
  // linearizing each channel above). black-on-white must yield 21:1.
  return (hi + 0.05) / (lo + 0.05);
}

/** Round to 2 decimals for stable reporting. */
export function ratio2(a: string, b: string): number {
  return Math.round(contrastRatio(a, b) * 100) / 100;
}

type TokenRef =
  | { n: NeutralStep }
  | { semantic: 'accent' | 'spend' | 'success' | 'danger' | 'textMuted' };

function resolve(ref: TokenRef, mode: Mode): string {
  if ('n' in ref) return tokens.neutral[mode][ref.n];
  return tokens[ref.semantic][mode];
}

const CSS_VAR_NAME: Record<string, string> = { textMuted: '--text-muted' };

function label(ref: TokenRef): string {
  if ('n' in ref) return `--n-${ref.n}`;
  return CSS_VAR_NAME[ref.semantic] ?? `--${ref.semantic}`;
}

export interface ContrastPair {
  /** Where this combination is painted, for the audit trail. */
  usage: string;
  fg: TokenRef;
  bg: TokenRef;
  /**
   * `normal` => must meet AA 4.5. `large` => text is >= 24px / 18.66px
   * bold (hero numbers, display headings), so AA 3:1 applies. `ui` =>
   * non-text affordance that conveys state (focus ring), 3:1.
   */
  kind: 'normal' | 'large' | 'ui';
  /**
   * Set when the pair is intentionally allowed below its nominal floor.
   * Exempt pairs are still reported with their real ratio, but they do
   * not fail the build. `note` is mandatory in spirit — an exemption
   * without a written rationale is just a silenced failure.
   */
  exempt?: boolean;
  note?: string;
}

/**
 * The audited surface. Each entry is a real fg-on-bg combination the
 * app renders. `kind` records *why* a given threshold applies so the
 * exceptions in the design-QA doc are defensible, not hand-waved.
 */
export const CONTRAST_PAIRS: ContrastPair[] = [
  // --- Primary body + headings on the two page surfaces ---
  { usage: 'body text on page', fg: { n: 900 }, bg: { n: 50 }, kind: 'normal' },
  { usage: 'body text on raised card', fg: { n: 900 }, bg: { n: 100 }, kind: 'normal' },
  { usage: 'body text on inset', fg: { n: 900 }, bg: { n: 150 }, kind: 'normal' },
  { usage: 'secondary text on page', fg: { n: 700 }, bg: { n: 50 }, kind: 'normal' },
  { usage: 'secondary text on card', fg: { n: 700 }, bg: { n: 100 }, kind: 'normal' },
  { usage: 'tertiary/help text on page', fg: { n: 600 }, bg: { n: 50 }, kind: 'normal' },

  // --- Muted captions / timestamps / helper text. These now resolve to
  //     the --text-muted token (alias of n-600), NOT n-500, so they clear
  //     AA for normal text. The old n-500 step is ~4.1:1 and fails here. ---
  { usage: 'muted text on page', fg: { semantic: 'textMuted' }, bg: { n: 50 }, kind: 'normal' },
  { usage: 'muted text on card', fg: { semantic: 'textMuted' }, bg: { n: 100 }, kind: 'normal' },

  // --- Brand accent: links, active nav, primary button label-on-fill ---
  { usage: 'accent link/text on page', fg: { semantic: 'accent' }, bg: { n: 50 }, kind: 'normal' },
  { usage: 'accent link on card', fg: { semantic: 'accent' }, bg: { n: 100 }, kind: 'normal' },

  // --- Money values (always tabular, mostly hero-size on stats) ---
  { usage: 'spend value (hero/large)', fg: { semantic: 'spend' }, bg: { n: 50 }, kind: 'large' },

  // --- Semantic states: success/danger inline text ---
  { usage: 'success text on page', fg: { semantic: 'success' }, bg: { n: 50 }, kind: 'normal' },
  { usage: 'danger text on page', fg: { semantic: 'danger' }, bg: { n: 50 }, kind: 'normal' },

  // --- Inverted fills (dark button, TTS play, avatar chips) ---
  { usage: 'inverted label on solid n-900', fg: { n: 50 }, bg: { n: 900 }, kind: 'normal' },

  // --- Label on a filled accent/danger button ---
  //
  // These are the pairs that were being painted as literal `text-white`, which
  // is fine on the light accent (6.5:1) and quietly illegible on the dark one
  // (#6ea8ff → 2.4:1). `--n-50` flips with the theme — near-white on the light
  // fill, near-black on the lighter dark fill — so it clears AA in both.
  //
  // Scope: this audits the *token pair*, so it catches someone retuning --accent
  // or --danger until the label stops clearing AA. It cannot see a component that
  // hard-codes `text-white` again, because that colour never passes through these
  // tokens — the guard for that is a rendered-output assertion, in
  // apps/web/tests/filled-button-contrast.test.tsx.
  {
    usage: 'label on filled accent button',
    fg: { n: 50 },
    bg: { semantic: 'accent' },
    kind: 'normal',
  },
  {
    usage: 'label on filled danger button',
    fg: { n: 50 },
    bg: { semantic: 'danger' },
    kind: 'normal',
  },

  // --- Non-text UI that conveys state: the focus ring must clear 3:1 ---
  { usage: 'focus ring on page', fg: { semantic: 'accent' }, bg: { n: 50 }, kind: 'ui' },
  // --- Decorative hairline: documented exemption (see `note`) ---
  {
    usage: 'card hairline border on page',
    fg: { n: 300 },
    bg: { n: 50 },
    kind: 'ui',
    exempt: true,
    note: 'Decorative hairline. The card is identified by its fill (--n-100/--n-150) and content, not its 1px edge, so WCAG 1.4.11 non-text contrast does not apply.',
  },
];

export interface AuditRow extends ContrastPair {
  mode: Mode;
  fgLabel: string;
  bgLabel: string;
  fgHex: string;
  bgHex: string;
  ratio: number;
  required: number;
  pass: boolean;
  /** Whether the build is allowed to fail on this row. */
  enforced: boolean;
}

function requiredFor(kind: ContrastPair['kind']): number {
  return kind === 'normal' ? AA_NORMAL : AA_LARGE;
}

/** Compute the full audit matrix (every pair x light/dark). */
export function auditContrast(): AuditRow[] {
  const modes: Mode[] = ['light', 'dark'];
  return CONTRAST_PAIRS.flatMap((pair) =>
    modes.map((mode): AuditRow => {
      const fgHex = resolve(pair.fg, mode);
      const bgHex = resolve(pair.bg, mode);
      const ratio = ratio2(fgHex, bgHex);
      const required = requiredFor(pair.kind);
      return {
        ...pair,
        mode,
        fgLabel: label(pair.fg),
        bgLabel: label(pair.bg),
        fgHex,
        bgHex,
        ratio,
        required,
        pass: ratio >= required,
        enforced: !pair.exempt,
      };
    }),
  );
}
