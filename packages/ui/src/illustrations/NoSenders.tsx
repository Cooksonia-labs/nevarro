import { IllustrationFrame } from './base';
import type { IllustrationProps } from './index';

export function NoSendersIllustration({ className, width, ariaLabel }: IllustrationProps) {
  return (
    <IllustrationFrame
      ariaLabel={ariaLabel ?? 'No senders yet'}
      {...(className !== undefined ? { className } : {})}
      {...(width !== undefined ? { width } : {})}
    >
      {/* Three stacked sender chips, one fading in */}
      <rect x="60" y="48" width="120" height="20" rx="3" />
      <circle cx="74" cy="58" r="5" />
      <path d="M88 56 L150 56" />
      <path d="M88 62 L130 62" />

      <rect x="60" y="74" width="120" height="20" rx="3" />
      <circle cx="74" cy="84" r="5" />
      <path d="M88 82 L150 82" />
      <path d="M88 88 L130 88" />

      <rect x="60" y="100" width="120" height="20" rx="3" strokeDasharray="3 3" opacity={0.65} />
      <circle cx="74" cy="110" r="5" strokeDasharray="3 3" opacity={0.65} />
      <path d="M88 108 L150 108" strokeDasharray="3 3" opacity={0.65} />
    </IllustrationFrame>
  );
}
