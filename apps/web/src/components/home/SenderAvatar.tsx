import { avatarColors, senderInitials } from '../../lib/inbox/avatar';
import { usePixelEgg } from '../../lib/delight/pixel-egg';
import { NewsletterLogo } from '../inbox/NewsletterLogo';
import { PixelMonogram } from '../inbox/PixelMark';

/**
 * A sender's mark on the reading Home. When we know the sender's `domain` we show
 * their real logo (via the `/logo` proxy), falling back to the deterministic
 * per-sender initials chip — hashed on sender id, light tint + dark same-hue
 * initials for AA — so a sender looks identical across the inbox and Home whether
 * or not a logo resolves.
 */
export function SenderAvatar({
  id,
  name,
  domain,
  size = 34,
}: {
  id: string;
  name: string;
  domain?: string;
  size?: number;
}) {
  const pixelated = usePixelEgg();
  if (domain) {
    return <NewsletterLogo domain={domain} name={name} seed={id} size={size} />;
  }
  const { bg, fg } = avatarColors(id);
  if (pixelated) {
    // 11px matches the rounded-[11px] the smooth chip below uses.
    return <PixelMonogram text={senderInitials(name)} bg={bg} fg={fg} size={size} radius={11} />;
  }
  return (
    <span
      aria-hidden
      className="grid flex-none place-items-center rounded-[11px] font-bold"
      style={{
        width: size,
        height: size,
        background: bg,
        color: fg,
        fontSize: size < 28 ? 11 : 13,
      }}
    >
      {senderInitials(name)}
    </span>
  );
}
