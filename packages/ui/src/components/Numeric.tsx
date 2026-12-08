import type { CSSProperties, ReactNode } from 'react';

export interface NumericProps {
  children: ReactNode;
  className?: string;
  /**
   * `mono` — JetBrains Mono with tabular figures. Use for cost columns,
   * stats tables, anything that must align vertically.
   *
   * `tnum` — keep the surrounding font (usually Inter) but request the
   * `tnum` OpenType feature so digits are equal-width. Use inline where
   * the digit sits next to body copy ("12 unread").
   */
  variant?: 'mono' | 'tnum';
  /** Render as `<span>` by default; pass `td` for table cells. */
  as?: 'span' | 'td' | 'div';
}

const TNUM_STYLE: CSSProperties = {
  fontFeatureSettings: '"tnum" 1, "lnum" 1',
  fontVariantNumeric: 'tabular-nums lining-nums',
};

/**
 * Render a number with tabular figures so values line up vertically in
 * tables and cards. `mono` swaps to JetBrains Mono for stats screens;
 * `tnum` keeps the surrounding face and just turns on the OpenType
 * feature. Currency formatting is the caller's job — pass a
 * pre-formatted string.
 */
export function Numeric({ children, className, variant = 'tnum', as = 'span' }: NumericProps) {
  const Component = as;
  return (
    <Component
      className={[variant === 'mono' ? 'font-mono' : '', className ?? ''].filter(Boolean).join(' ')}
      style={TNUM_STYLE}
    >
      {children}
    </Component>
  );
}
