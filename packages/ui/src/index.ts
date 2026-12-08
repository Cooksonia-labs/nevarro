// Public surface of @nevarro/ui. Consumed by apps/web, apps/mobile and
// apps/extension, and copied wholesale into the api, worker and web images
// (`COPY packages packages` in all three Dockerfiles) — which is why every
// service's Railway watchPatterns includes the packages glob. See
// followups/railway-watch-patterns.md.
export { fontFamily, fontSize } from './typography';
export type { FontSizeStep } from './typography';
export { Prose } from './components/Prose';
export type { ProseProps } from './components/Prose';
export { Numeric } from './components/Numeric';
export type { NumericProps } from './components/Numeric';
export { Mark, Wordmark, Logo, MARK_GEOMETRY } from './brand/logo';
export { tokens, neutralSteps, cssVars, tailwindColors } from './tokens';
export {
  AA_NORMAL,
  AA_LARGE,
  parseHex,
  relativeLuminance,
  contrastRatio,
  ratio2,
  CONTRAST_PAIRS,
  auditContrast,
} from './contrast';
export type { ContrastPair, AuditRow } from './contrast';
export * from './icons';
export * as HomeIcons from './icons/home';
export * from './illustrations';
export * from './components/states';
export * from './components/settings';

// Motion primitives (Task 4.3) — framer-motion-backed, reduced-motion aware.
export { duration, easing, spring, reducedMotion } from './motion';
export type { Duration, Easing, Spring } from './motion';
export { usePrefersReducedMotion } from './hooks/usePrefersReducedMotion';
export { FadeIn, SlideIn, Stagger, StaggerItem } from './components/Motion';
export type {
  FadeInProps,
  SlideInProps,
  SlideDirection,
  StaggerProps,
  StaggerItemProps,
} from './components/Motion';
