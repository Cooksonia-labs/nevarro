const cache = new Map<string, AvatarColors>();

// Deterministic per-sender palette as hue/saturation pairs. We render a
// light tinted chip with dark same-hue initials (not white-on-saturated):
// white text fails WCAG AA on the mid-tone golds/greens, whereas a light
// tint + dark text clears 4.5:1 for every hue and reads the same in both
// page themes. DJB2 hash on the seed keeps a sender's colour stable.
const PALETTE = [
  { h: 212, s: 60 },
  { h: 28, s: 65 },
  { h: 150, s: 45 },
  { h: 0, s: 55 },
  { h: 265, s: 45 },
  { h: 195, s: 55 },
  { h: 45, s: 65 },
  { h: 330, s: 50 },
  { h: 180, s: 40 },
  { h: 85, s: 45 },
] as const;

export interface AvatarColors {
  /** Light tinted chip background. */
  bg: string;
  /** Dark same-hue text for the initials (>= 4.5:1 on `bg`). */
  fg: string;
}

function hash(seed: string): number {
  let h = 5381;
  for (let i = 0; i < seed.length; i++) h = ((h << 5) + h + seed.charCodeAt(i)) | 0;
  return Math.abs(h);
}

export function avatarColors(seed: string): AvatarColors {
  const cached = cache.get(seed);
  if (cached) return cached;
  const { h, s } = PALETTE[hash(seed) % PALETTE.length]!;
  const colors: AvatarColors = { bg: `hsl(${h} ${s}% 90%)`, fg: `hsl(${h} ${s}% 24%)` };
  cache.set(seed, colors);
  return colors;
}

export function senderInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return (parts[0]![0]! + parts[1]![0]!).toUpperCase();
}
