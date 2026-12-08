/**
 * The initials chip a newsletter falls back to when it has no usable logo.
 *
 * A port of `apps/web/src/lib/inbox/avatar.ts` — same DJB2 hash, same ten
 * hue/saturation pairs, same lightness stops — so a publication wears the same
 * colour in the reading inbox and in the mail. It is a copy rather than an
 * import because `@nevarro/email` is consumed by the API, which should not pull
 * in a web app's source to send a digest. `tests/email-monogram-parity.test.ts`
 * asserts the two agree, so the duplication cannot drift silently.
 *
 * **Hex, not `hsl()`, and that is the whole reason this file does colour maths.**
 * The chip's colour has to reach the `bgcolor` attribute, which predates CSS
 * colour functions and is parsed as a hex triplet — and Outlook's Word engine
 * drops `hsl()` in a style attribute too. The web file can emit
 * `hsl(212 60% 90%)` and be read by a browser; here that renders as no
 * background at all, which is exactly the blank square the fallback exists to
 * prevent.
 */

/** Mirrors `PALETTE` in `apps/web/src/lib/inbox/avatar.ts`. Keep in step. */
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

/** The two lightness stops the web chip uses: light tint, dark same-hue ink. */
const BG_LIGHTNESS = 90;
const FG_LIGHTNESS = 24;

export interface MonogramColors {
  /** Light tinted chip background, as `#RRGGBB`. */
  bg: string;
  /** Dark same-hue initials (>= 4.5:1 on `bg`), as `#RRGGBB`. */
  fg: string;
}

/** DJB2, identical to the web hash so a seed lands on the same palette entry. */
function hash(seed: string): number {
  let h = 5381;
  for (let i = 0; i < seed.length; i++) h = ((h << 5) + h + seed.charCodeAt(i)) | 0;
  return Math.abs(h);
}

/** `h` in degrees, `s`/`l` in percent. Rounds each channel like a browser does. */
function hslToHex(h: number, s: number, l: number): string {
  const sat = s / 100;
  const lum = l / 100;
  const c = (1 - Math.abs(2 * lum - 1)) * sat;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = lum - c / 2;

  const [r, g, b] =
    h < 60
      ? [c, x, 0]
      : h < 120
        ? [x, c, 0]
        : h < 180
          ? [0, c, x]
          : h < 240
            ? [0, x, c]
            : h < 300
              ? [x, 0, c]
              : [c, 0, x];

  const channel = (v: number) =>
    Math.round((v + m) * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${channel(r)}${channel(g)}${channel(b)}`.toUpperCase();
}

/**
 * The deterministic chip colours for a seed (the sender's domain, normally).
 *
 * No cache, unlike the web version: a digest renders each sender once and the
 * process is long-lived, so a module-level `Map` here would only ever grow.
 */
export function monogramColors(seed: string): MonogramColors {
  const { h, s } = PALETTE[hash(seed) % PALETTE.length]!;
  return { bg: hslToHex(h, s, BG_LIGHTNESS), fg: hslToHex(h, s, FG_LIGHTNESS) };
}

/** One or two initials. Mirrors `senderInitials` in the web avatar module. */
export function monogramInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return (parts[0]![0]! + parts[1]![0]!).toUpperCase();
}

/** The size buckets `/logo` is asked for. Mirrors `apps/web/src/lib/logo.ts`. */
const ALLOWED_SIZES = [32, 64, 128, 256] as const;

/**
 * Absolute URL to the `/logo` proxy for a sender domain.
 *
 * Absolute because an email client has no document base, and pointed at our own
 * origin rather than an icon service directly — the proxy is what keeps which
 * newsletters a reader subscribes to from leaking to a third party, and that
 * matters more in mail than in the app, since the fetch happens from the
 * reader's client (or Gmail's image proxy) rather than from our page.
 *
 * `fallback=monogram` is what makes this safe to point an email at. Without it
 * the proxy 404s when no mark exists, and a mail client answers a 404 by drawing
 * its own broken-image glyph over the alt text — the one outcome the fallback is
 * supposed to prevent, on exactly the publications that never get a logo. With
 * it the request always resolves to a picture, and `name` is what the initials
 * are derived from server-side.
 *
 * Returns `null` for an unusable domain so the caller renders the monogram
 * alone rather than an `<img>` that cannot resolve.
 */
export function logoProxyUrl(
  apiOrigin: string,
  domain: string,
  senderName: string,
  renderSize = 40,
): string | null {
  // A missing origin means no logo, not a thrown digest. This is reachable only
  // from a caller that skipped `apiOrigin` — which typing prevents in `src` but
  // not in the plain-JS tests — and a send that dies is far worse than a chip.
  if (!apiOrigin) return null;
  const host =
    domain
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .split('/')[0] ?? '';
  if (!host) return null;
  const sz = ALLOWED_SIZES.find((s) => s >= renderSize * 2) ?? 256;
  const base = apiOrigin.replace(/\/$/, '');
  return (
    `${base}/logo?domain=${encodeURIComponent(host)}&sz=${sz}` +
    `&fallback=monogram&name=${encodeURIComponent(senderName)}`
  );
}
