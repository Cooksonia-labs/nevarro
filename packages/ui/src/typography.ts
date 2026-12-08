/**
 * Nevarro type system.
 *
 * Each step bundles size + line-height + tracking as a single token. No
 * one-off `text-[17px]` anywhere in the app — pick a step or add one here.
 *
 * Families:
 *   - sans  → Apple system (SF Pro), Inter Variable fallback   (UI, headings)
 *   - serif → Source Serif 4 Variable                          (long-form reading)
 *   - mono  → Apple SF Mono, JetBrains Mono Variable fallback  (tabular numerics)
 *
 * The UI face leads with the platform system stack so it renders as SF Pro on
 * Apple devices (the iOS / macOS feel) and falls back to self-hosted Inter
 * Variable — geometrically close — everywhere else.
 *
 * Consumed by Tailwind via `fontFamily` and `fontSize` overrides in
 * `apps/web/tailwind.config.js`. Tailwind's `fontSize` accepts the tuple
 * form `[size, { lineHeight, letterSpacing }]`, which is the shape we
 * export here.
 */

export const fontFamily = {
  sans: [
    'ui-sans-serif',
    '-apple-system',
    'BlinkMacSystemFont',
    'SF Pro Text',
    'Inter Variable',
    'system-ui',
    'Segoe UI',
    'Roboto',
    'sans-serif',
  ],
  // `'Source Serif 4 Variable'` MUST keep its inner quotes. Tailwind joins this
  // array into the CSS declaration verbatim, and an unquoted CSS identifier
  // cannot start with a digit — so the bare form emits
  // `font-family: Source Serif 4 Variable, …`, which the browser rejects as
  // invalid and drops *entirely*. The rule then exists with an empty body and
  // every `font-serif` element silently falls back to the inherited sans face.
  // No error, no warning; it only shows up in `getComputedStyle`.
  // The other two stacks need no quoting: every multi-word name in them starts
  // with a letter.
  serif: [
    "'Source Serif 4 Variable'",
    'ui-serif',
    'Georgia',
    'Cambria',
    'Times New Roman',
    'serif',
  ],
  mono: [
    'ui-monospace',
    'SFMono-Regular',
    'SF Mono',
    'JetBrains Mono Variable',
    'Menlo',
    'Consolas',
    'monospace',
  ],
} as const;

type Step = [size: string, options: { lineHeight: string; letterSpacing: string }];

/**
 * UI scale (Inter). Seven steps. Tracking tightens as size grows — display
 * type doesn't need the open tracking that small UI labels do.
 *
 * Plus three `prose-*` steps for long-form serif reading (Source Serif 4).
 * They live on the same map so the "no `text-[17px]` anywhere" rule
 * applies uniformly: every size in the codebase is a named token.
 */
export const fontSize = {
  xs: ['0.75rem', { lineHeight: '1rem', letterSpacing: '0.01em' }],
  sm: ['0.875rem', { lineHeight: '1.25rem', letterSpacing: '0.005em' }],
  base: ['1rem', { lineHeight: '1.5rem', letterSpacing: '0' }],
  lg: ['1.125rem', { lineHeight: '1.75rem', letterSpacing: '-0.005em' }],
  xl: ['1.375rem', { lineHeight: '1.875rem', letterSpacing: '-0.01em' }],
  '2xl': ['1.75rem', { lineHeight: '2.125rem', letterSpacing: '-0.015em' }],
  '3xl': ['2.25rem', { lineHeight: '2.5rem', letterSpacing: '-0.02em' }],
  'prose-sm': ['1rem', { lineHeight: '1.625rem', letterSpacing: '0' }],
  'prose-base': ['1.0625rem', { lineHeight: '1.75rem', letterSpacing: '0' }],
  'prose-lg': ['1.125rem', { lineHeight: '1.875rem', letterSpacing: '0' }],
} as const satisfies Record<string, Step>;

export type FontSizeStep = keyof typeof fontSize;
