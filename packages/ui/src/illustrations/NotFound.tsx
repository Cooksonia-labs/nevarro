import { IllustrationFrame } from './base';
import type { IllustrationProps } from './index';

export function NotFoundIllustration({ className, width, ariaLabel }: IllustrationProps) {
  return (
    <IllustrationFrame
      ariaLabel={ariaLabel ?? 'Page not found'}
      {...(className !== undefined ? { className } : {})}
      {...(width !== undefined ? { width } : {})}
    >
      {/* "404" rendered in line strokes so it inherits color */}
      <path d="M70 60 L70 100 L96 100" />
      <path d="M96 60 L96 110" />
      <circle cx="120" cy="85" r="20" />
      <path d="M170 60 L170 100 L196 100" />
      <path d="M196 60 L196 110" />
      {/* Subtle compass arrow at the bottom */}
      <path d="M110 130 L130 130" />
      <path d="M126 126 L130 130 L126 134" />
    </IllustrationFrame>
  );
}
