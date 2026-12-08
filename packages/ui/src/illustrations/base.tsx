import type { ReactNode } from 'react';

interface FrameProps {
  ariaLabel: string;
  className?: string;
  width?: number;
  children: ReactNode;
}

/**
 * Shared SVG frame for every illustration so the recipe (viewBox,
 * stroke width, line caps) lives in exactly one place.
 */
export function IllustrationFrame({ ariaLabel, className, width = 160, children }: FrameProps) {
  return (
    <svg
      role="img"
      aria-label={ariaLabel}
      width={width}
      height={(width * 160) / 240}
      viewBox="0 0 240 160"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      xmlns="http://www.w3.org/2000/svg"
    >
      {children}
    </svg>
  );
}
