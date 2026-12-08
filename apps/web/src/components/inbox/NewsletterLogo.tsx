import { useState } from 'react';
import { avatarColors, senderInitials } from '../../lib/inbox/avatar';
import { usePixelEgg } from '../../lib/delight/pixel-egg';
import { logoUrl } from '../../lib/logo';
import { PixelLogo, PixelMonogram } from './PixelMark';

export interface NewsletterLogoProps {
  domain: string;
  name: string;
  size?: number;
  /** Stable seed for the fallback initials colour (defaults to the domain). */
  seed?: string;
}

/**
 * A newsletter's logo. There is ALWAYS one — either the site's real favicon or a
 * deterministic branded monogram, never a generic "web" globe.
 *
 * The real icon is served from our own origin via the `/logo` proxy, so which
 * newsletters a user reads never leaks to a third-party favicon service. The
 * proxy resolves each domain against several icon services and serves the
 * highest-resolution mark it finds, 404ing when none is usable (including one
 * too small to render sharply) — so a 404 here means "no good logo exists", the
 * `<img>` onError fires, and we fall back cleanly.
 *
 * **The chip paints no background of its own.** The proxy normalises every mark
 * onto the right bed already: a brand that owns its field (Stratechery's orange,
 * Bloomberg's black disc) is flooded to the edges with that colour, and a
 * free-standing glyph is either left transparent — so it sits on the page in
 * whichever theme is active — or bedded to guarantee contrast. Painting `bg-white`
 * here, as this used to, put a white square behind every mark: a pale rim around
 * the branded tiles and a glaring white block on the dark theme.
 *
 * When the `pixel` easter egg is on, both branches render to a canvas as chunky
 * pixel art instead — see `PixelMark`.
 *
 * The fallback is a colored initials chip, keyed via the same deterministic
 * palette the inbox sender avatars use (`avatarColors`), so a given newsletter
 * always gets the same on-brand mark. `domain` may carry a path (e.g.
 * "tldr.tech/ai" or "buttondown.com/jane") — only the host is used for the lookup.
 */
export function NewsletterLogo({ domain, name, size = 36, seed }: NewsletterLogoProps) {
  const [failed, setFailed] = useState(false);
  const pixelated = usePixelEgg();
  const host = domain.split('/')[0] ?? domain;
  // Continuous-corner radius that scales with the chip (≈11px at 36px).
  const radius = Math.round(size * 0.3);

  if (failed || !host) {
    const { bg, fg } = avatarColors(seed || host || name);
    const initials = senderInitials(name);
    if (pixelated) {
      return <PixelMonogram text={initials} bg={bg} fg={fg} size={size} radius={radius} />;
    }
    return (
      <span
        aria-hidden="true"
        style={{
          width: size,
          height: size,
          borderRadius: radius,
          backgroundColor: bg,
          color: fg,
          fontSize: Math.max(10, Math.round(size * 0.36)),
        }}
        className="grid shrink-0 place-items-center font-bold"
      >
        {initials}
      </span>
    );
  }

  const src = logoUrl(host, size);
  if (pixelated) {
    return <PixelLogo src={src} size={size} radius={radius} onError={() => setFailed(true)} />;
  }

  return (
    <img
      src={src}
      alt=""
      style={{ width: size, height: size, borderRadius: radius }}
      loading="lazy"
      onError={() => setFailed(true)}
      className="shrink-0 border border-[color:var(--n-200)] object-contain"
    />
  );
}
