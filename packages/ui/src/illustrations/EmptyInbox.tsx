import { IllustrationFrame } from './base';
import type { IllustrationProps } from './index';

export function EmptyInboxIllustration({ className, width, ariaLabel }: IllustrationProps) {
  return (
    <IllustrationFrame
      ariaLabel={ariaLabel ?? 'Empty inbox'}
      {...(className !== undefined ? { className } : {})}
      {...(width !== undefined ? { width } : {})}
    >
      {/* Tray */}
      <path d="M60 80 L60 120 L180 120 L180 80" />
      <path d="M60 80 L80 60 L160 60 L180 80" />
      {/* Slot */}
      <path d="M88 80 L100 90 L140 90 L152 80" />
      {/* Floating envelope above */}
      <rect x="100" y="28" width="40" height="24" rx="2" />
      <path d="M100 32 L120 44 L140 32" />
    </IllustrationFrame>
  );
}
