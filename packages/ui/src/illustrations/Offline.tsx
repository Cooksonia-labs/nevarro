import { IllustrationFrame } from './base';
import type { IllustrationProps } from './index';

export function OfflineIllustration({ className, width, ariaLabel }: IllustrationProps) {
  return (
    <IllustrationFrame
      ariaLabel={ariaLabel ?? 'Offline'}
      {...(className !== undefined ? { className } : {})}
      {...(width !== undefined ? { width } : {})}
    >
      {/* Wifi arcs (broken — note the missing top arc) */}
      <path d="M70 100 Q120 60 170 100" strokeDasharray="3 4" opacity={0.5} />
      <path d="M85 110 Q120 80 155 110" />
      <path d="M100 120 Q120 105 140 120" />
      <circle cx="120" cy="130" r="3" />
      {/* Slash through the stack */}
      <path d="M70 60 L170 130" />
    </IllustrationFrame>
  );
}
