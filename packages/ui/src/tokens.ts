/**
 * Nevarro brand tokens.
 *
 * Direction: Financial leaning Editorial. Numbers feel authoritative;
 * prose feels inviting. Neutrals are warm (paper + ink), not corporate gray.
 *
 * This file is the single source of truth for color. Consume via the
 * `tokens` object in TS, or via the CSS variables emitted by `cssVars()`
 * (mounted in apps/web/src/index.css).
 */

const NEUTRAL_STEPS = [50, 100, 150, 200, 300, 400, 500, 600, 700, 800, 900, 950] as const;

export type NeutralStep = (typeof NEUTRAL_STEPS)[number];

type NeutralRamp = Record<NeutralStep, string>;

// Cool slate neutrals (rebrand). Hue shifted warm-paper -> cool-slate to sit
// under the blue identity and the slate wordmark; lightness steps match
// the old ramp so WCAG contrast ratios are preserved.
const neutralLight: NeutralRamp = {
  50: '#F8FAFC',
  100: '#F1F5F9',
  150: '#EAEFF5',
  200: '#E2E8F0',
  300: '#CBD5E1',
  400: '#94A3B8',
  500: '#64748B',
  600: '#475569',
  700: '#334155',
  800: '#1E293B',
  900: '#111E30',
  950: '#0B1220',
};

const neutralDark: NeutralRamp = {
  50: '#0B1220',
  100: '#101A2A',
  150: '#16202F',
  200: '#1E293B',
  300: '#334155',
  400: '#475569',
  500: '#64748B',
  600: '#94A3B8',
  700: '#CBD5E1',
  800: '#E2E8F0',
  900: '#F1F5F9',
  950: '#F8FAFC',
};

// Interaction + state tokens. accent is the AA-safe deep variant of the
// brand blue (used for text, links, fills, focus); the vivid brand colors
// below are reserved for the logo mark.
const accent = { light: '#0052D9', dark: '#6EA8FF' } as const;
const spend = { light: '#B0741F', dark: '#E5A646' } as const;
const success = { light: '#0C7E57', dark: '#34C794' } as const;
const danger = { light: '#DC2626', dark: '#F87171' } as const;

// Vivid brand palette (Nevarro folded-paper mark) — logo mark ONLY (the
// vivid blue fails AA on paper). Reach for accent for anything interactive.
const brand = {
  blue: '#0061FF',
  blueDeep: '#0052D9',
  navy: '#0A2540',
  ice: '#BFD9FF',
} as const;

// Muted body/caption text. Aliases the n-600 ramp step (6.5:1+ on the
// n-50 page in both themes) because the lighter n-500 only reaches
// ~4.1:1 and fails WCAG AA for normal-size text. Use this for
// timestamps / helper text / captions instead of reaching for n-500.
const textMuted = { light: neutralLight[600], dark: neutralDark[600] } as const;

export const tokens = {
  neutral: { light: neutralLight, dark: neutralDark },
  accent,
  spend,
  success,
  danger,
  textMuted,
  brand,
} as const;

export const neutralSteps = NEUTRAL_STEPS;

/**
 * Build the CSS variable declarations for a given mode. Mounted under
 * `:root` for light and `html.dark` for dark. Variable names:
 *   --n-50 .. --n-950   neutral ramp
 *   --accent            single brand accent
 *   --spend             money UI only
 *   --success, --danger semantic states
 *   --text-muted        AA-safe muted text (alias of n-600)
 */
export function cssVars(mode: 'light' | 'dark'): string {
  const ramp = mode === 'light' ? neutralLight : neutralDark;
  const lines = NEUTRAL_STEPS.map((step) => `  --n-${step}: ${ramp[step]};`);
  lines.push(`  --accent: ${accent[mode]};`);
  lines.push(`  --spend: ${spend[mode]};`);
  lines.push(`  --success: ${success[mode]};`);
  lines.push(`  --danger: ${danger[mode]};`);
  // Alias the ramp so it tracks any future retune of n-600.
  lines.push(`  --text-muted: var(--n-600);`);
  // Vivid brand colors (logo mark) — identical in both modes.
  lines.push(`  --brand-blue: ${brand.blue};`);
  lines.push(`  --brand-blue-deep: ${brand.blueDeep};`);
  lines.push(`  --brand-navy: ${brand.navy};`);
  lines.push(`  --brand-ice: ${brand.ice};`);
  return lines.join('\n');
}

/**
 * Tailwind color map. Maps each token to its CSS variable so dark mode
 * works via the `class` strategy without rebuilding utilities.
 */
export const tailwindColors = {
  neutral: Object.fromEntries(
    NEUTRAL_STEPS.map((step) => [String(step), `var(--n-${step})`]),
  ) as Record<string, string>,
  accent: 'var(--accent)',
  spend: 'var(--spend)',
  success: 'var(--success)',
  danger: 'var(--danger)',
  muted: 'var(--text-muted)',
  'brand-blue': 'var(--brand-blue)',
  'brand-blue-deep': 'var(--brand-blue-deep)',
  'brand-navy': 'var(--brand-navy)',
  'brand-ice': 'var(--brand-ice)',
};
