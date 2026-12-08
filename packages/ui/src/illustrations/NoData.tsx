import { IllustrationFrame } from './base';
import type { IllustrationProps } from './index';

export function NoDataIllustration({ className, width, ariaLabel }: IllustrationProps) {
  return (
    <IllustrationFrame
      ariaLabel={ariaLabel ?? 'No data yet'}
      {...(className !== undefined ? { className } : {})}
      {...(width !== undefined ? { width } : {})}
    >
      {/* Axes */}
      <path d="M60 120 L180 120" />
      <path d="M60 50 L60 120" />
      {/* Dotted "future" bars */}
      <rect x="80" y="90" width="14" height="30" strokeDasharray="3 3" opacity={0.6} />
      <rect x="104" y="78" width="14" height="42" strokeDasharray="3 3" opacity={0.6} />
      <rect x="128" y="98" width="14" height="22" strokeDasharray="3 3" opacity={0.6} />
      <rect x="152" y="86" width="14" height="34" strokeDasharray="3 3" opacity={0.6} />
      {/* Cursor blink — single solid bar to suggest "first datapoint" */}
      <rect x="56" y="108" width="6" height="12" />
    </IllustrationFrame>
  );
}
