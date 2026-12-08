// Import the pure typography tokens via the dedicated subpath, NOT the
// package barrel. PostCSS evaluates this config in a loader that can't
// resolve the barrel's extensionless `.tsx` React re-exports, so pulling
// in `@nevarro/ui` here breaks `vite build`. The subpath is React-free.
import { fontFamily, fontSize } from '@nevarro/ui/typography';

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}', '../../packages/ui/src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        neutral: {
          50: 'var(--n-50)',
          100: 'var(--n-100)',
          150: 'var(--n-150)',
          200: 'var(--n-200)',
          300: 'var(--n-300)',
          400: 'var(--n-400)',
          500: 'var(--n-500)',
          600: 'var(--n-600)',
          700: 'var(--n-700)',
          800: 'var(--n-800)',
          900: 'var(--n-900)',
          950: 'var(--n-950)',
        },
        accent: 'var(--accent)',
        spend: 'var(--spend)',
        success: 'var(--success)',
        danger: 'var(--danger)',
        // AA-safe muted text (alias of n-600). Prefer `text-muted` over
        // `text-neutral-500`, which fails WCAG AA for normal-size text.
        muted: 'var(--text-muted)',
        // Vivid brand colors — logo mark only, not for text.
        'brand-blue': 'var(--brand-blue)',
        'brand-blue-deep': 'var(--brand-blue-deep)',
        'brand-navy': 'var(--brand-navy)',
        'brand-ice': 'var(--brand-ice)',
      },
      fontFamily,
      fontSize,
      // Apple-grade continuous corners — a touch rounder across the board so
      // cards, controls, and sheets read as iOS/macOS surfaces (pills via
      // rounded-full are unchanged).
      borderRadius: {
        sm: '0.25rem', // 4px
        DEFAULT: '0.375rem', // 6px
        md: '0.5rem', // 8px
        lg: '0.625rem', // 10px
        xl: '0.875rem', // 14px
        '2xl': '1.125rem', // 18px
        '3xl': '1.5rem', // 24px
      },
      // Soft, layered, low-opacity shadows (Apple leans on diffuse depth, not
      // hard drop shadows). Near-invisible in dark mode by design.
      boxShadow: {
        sm: '0 1px 2px rgb(0 0 0 / 0.04), 0 1px 1px rgb(0 0 0 / 0.03)',
        DEFAULT: '0 1px 3px rgb(0 0 0 / 0.05), 0 1px 2px rgb(0 0 0 / 0.03)',
        md: '0 4px 14px rgb(0 0 0 / 0.06), 0 2px 4px rgb(0 0 0 / 0.04)',
        lg: '0 12px 32px rgb(0 0 0 / 0.10), 0 4px 10px rgb(0 0 0 / 0.05)',
        xl: '0 24px 56px rgb(0 0 0 / 0.14), 0 8px 18px rgb(0 0 0 / 0.06)',
      },
      transitionTimingFunction: {
        // Apple's standard sheet/transition ease-out, plus a gentle spring.
        ios: 'cubic-bezier(0.32, 0.72, 0, 1)',
        spring: 'cubic-bezier(0.34, 1.56, 0.64, 1)',
      },
      keyframes: {
        // Delight (Task 4.13). Applied only when motion is enabled —
        // see apps/web/src/lib/delight/motion.ts. Keep them subtle.
        'save-pop': {
          '0%': { transform: 'scale(1)' },
          '35%': { transform: 'scale(1.32)' },
          '65%': { transform: 'scale(0.94)' },
          '100%': { transform: 'scale(1)' },
        },
        shimmer: {
          '0%': { transform: 'translateX(-100%)' },
          '100%': { transform: 'translateX(100%)' },
        },
        'row-exit': {
          '0%': { transform: 'translateX(0)', opacity: '1' },
          '100%': { transform: 'translateX(12%)', opacity: '0' },
        },
        'milestone-pop': {
          '0%': { transform: 'scale(0.9)', opacity: '0' },
          '60%': { transform: 'scale(1.02)', opacity: '1' },
          '100%': { transform: 'scale(1)', opacity: '1' },
        },
        // Indeterminate progress sweep for the security-check gate.
        'security-sweep': {
          '0%': { transform: 'translateX(-110%)' },
          '100%': { transform: 'translateX(330%)' },
        },
        // Pixel egg: the "PIXEL MODE" banner arriving.
        'pixel-toast-in': {
          '0%': { transform: 'translate(-50%, 8px) scale(0.9)', opacity: '0' },
          '100%': { transform: 'translate(-50%, 0) scale(1)', opacity: '1' },
        },
        // Text caret in the auth panel's Discover demo, while the query types
        // itself. Hard on/off — a fading caret reads as a rendering artefact.
        'caret-blink': {
          '0%, 49%': { opacity: '1' },
          '50%, 100%': { opacity: '0' },
        },
      },
      animation: {
        'save-pop': 'save-pop 360ms cubic-bezier(0.34, 1.56, 0.64, 1)',
        shimmer: 'shimmer 1.4s ease-in-out infinite',
        'row-exit': 'row-exit 200ms ease-in forwards',
        'milestone-pop': 'milestone-pop 320ms cubic-bezier(0.34, 1.56, 0.64, 1) forwards',
        'security-sweep': 'security-sweep 1.1s ease-in-out infinite',
        // steps() rather than a smooth ease — the arrival should look quantised
        // too, like everything else the egg touches.
        'pixel-toast-in': 'pixel-toast-in 240ms steps(4, end) forwards',
        'caret-blink': 'caret-blink 1s steps(1, end) infinite',
      },
    },
  },
  plugins: [],
};
