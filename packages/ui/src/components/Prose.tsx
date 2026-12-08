import type { ReactNode } from 'react';

export interface ProseProps {
  children: ReactNode;
  className?: string;
  size?: 'sm' | 'base' | 'lg';
}

/**
 * Reading-prose wrapper for rendered newsletter / web-clip bodies.
 *
 * Paragraph rhythm, blockquote, lists, inline code, image captions,
 * footnotes — all handled by the `prose-nevarro` CSS in
 * `apps/web/src/styles/prose.css`. Selectors target the raw HTML coming
 * out of the newsletter ingest pipeline, so we don't need a sanitiser
 * tree-walk to add Tailwind classes per node.
 *
 * Three sizes target reading width on phone / laptop / desktop reader:
 *   sm    body 1rem    — phones
 *   base  body 17px    — 13" laptop, default for inbox preview
 *   lg    body 1.125rem — full-screen reader view
 */
const sizeClass = {
  sm: 'text-prose-sm',
  base: 'text-prose-base',
  lg: 'text-prose-lg',
} as const;

export function Prose({ children, className, size = 'base' }: ProseProps) {
  return (
    <div
      data-prose-size={size}
      className={[
        'prose-nevarro',
        // Use the theme token (flips via the --n-* overrides used app-wide and
        // by the reader themes) — not Tailwind dark: utilities, which don't
        // track the app's class-based dark mode and left prose text dark-on-dark.
        'font-serif text-[color:var(--n-800)]',
        sizeClass[size],
        className ?? '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {children}
    </div>
  );
}
