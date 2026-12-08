import { useState } from 'react';
import { avatarColors, senderInitials } from '../../lib/inbox/avatar';

/**
 * A creator's face — their photo when the catalog has one, a deterministic
 * initials monogram when it doesn't.
 *
 * The monogram is the common case, not the edge case: catalog creators are built
 * from a newsletter's `author` string alone, so they carry no image until the
 * live/enrichment pass fills one in. Treat the monogram as the design, not a
 * placeholder to be embarrassed about.
 *
 * It shares `avatarColors` / `senderInitials` with `NewsletterLogo` and
 * `SenderAvatar`, so a person and a publication drawn side by side in Discover
 * come out of the same palette instead of two look-alike-but-different ones. The
 * palette is AA-safe by construction (90%-light background, 24%-light text).
 */
export function CreatorAvatar({
  name,
  image,
  size = 56,
  seed,
}: {
  name: string;
  image?: string;
  size?: number;
  /** Stable identity for the colour hash; falls back to the name. */
  seed?: string;
}) {
  const [broken, setBroken] = useState(false);

  if (image && !broken) {
    return (
      <img
        src={image}
        alt=""
        width={size}
        height={size}
        loading="lazy"
        onError={() => setBroken(true)}
        className="shrink-0 rounded-full object-cover"
        style={{ width: size, height: size }}
      />
    );
  }

  const { bg, fg } = avatarColors(seed || name);
  return (
    <span
      aria-hidden="true"
      className="flex shrink-0 items-center justify-center rounded-full font-semibold"
      style={{
        width: size,
        height: size,
        backgroundColor: bg,
        color: fg,
        fontSize: Math.round(size * 0.36),
      }}
    >
      {senderInitials(name)}
    </span>
  );
}
