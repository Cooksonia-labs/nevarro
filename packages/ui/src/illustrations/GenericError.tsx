import { IllustrationFrame } from './base';
import type { IllustrationProps } from './index';

export function GenericErrorIllustration({ className, width, ariaLabel }: IllustrationProps) {
  return (
    <IllustrationFrame
      ariaLabel={ariaLabel ?? 'Something went wrong'}
      {...(className !== undefined ? { className } : {})}
      {...(width !== undefined ? { width } : {})}
    >
      {/* Page with crumpled corner */}
      <path d="M70 30 L150 30 L170 50 L170 130 L70 130 Z" />
      <path d="M150 30 L150 50 L170 50" />
      {/* Small worried face — two eyes and a flat mouth */}
      <circle cx="105" cy="80" r="2.5" />
      <circle cx="135" cy="80" r="2.5" />
      <path d="M100 105 Q120 95 140 105" />
    </IllustrationFrame>
  );
}
