import { describe, expect, it } from 'vitest';
import { monogramColors, monogramInitials } from '@nevarro/email';
// The web app's own avatar module, imported across the app boundary on purpose:
// the point of this file is that the two implementations agree, and it can only
// prove that by holding both.
import { avatarColors, senderInitials } from '../../web/src/lib/inbox/avatar.js';

/**
 * `packages/email/src/monogram.ts` is a hand copy of
 * `apps/web/src/lib/inbox/avatar.ts` — same DJB2 hash, same ten hue/saturation
 * pairs, same lightness stops — because `@nevarro/email` is consumed by the API
 * and must not import a web app to send a digest.
 *
 * A copy that nothing compares is a copy that drifts, and the drift here is
 * invisible: a newsletter would simply wear one colour in the inbox and a
 * different one in the mail, which nobody would think to check. So compare them.
 *
 * The email side additionally converts to hex, since `bgcolor` and Outlook both
 * refuse `hsl()`. `hslToHexParity` below is the assertion that the conversion is
 * faithful rather than merely plausible.
 */

/** Parses `hsl(212 60% 90%)` — the exact shape the web module emits. */
function parseHsl(value: string): { h: number; s: number; l: number } {
  const m = /^hsl\((\d+(?:\.\d+)?) (\d+(?:\.\d+)?)% (\d+(?:\.\d+)?)%\)$/.exec(value);
  if (!m) throw new Error(`web avatar no longer emits the hsl() shape this test parses: ${value}`);
  return { h: Number(m[1]), s: Number(m[2]), l: Number(m[3]) };
}

/** An independent HSL→RGB, so a bug in the port cannot also pass the check. */
function hslToHexIndependently({ h, s, l }: { h: number; s: number; l: number }): string {
  const a = (s / 100) * Math.min(l / 100, 1 - l / 100);
  const channel = (n: number) => {
    const k = (n + h / 30) % 12;
    const v = l / 100 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(255 * v)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${channel(0)}${channel(8)}${channel(4)}`.toUpperCase();
}

// Seeds chosen to land on different palette entries; the domains are real ones
// from the catalog so a reviewer can sanity-check a colour by eye.
const SEEDS = [
  'platformer.news',
  'stratechery.com',
  'dbweekly.com',
  'nodeweekly.com',
  'astralcodexten.substack.com',
  'newsletter.pragmaticengineer.com',
  '',
  'a',
];

describe('the email monogram matches the app avatar', () => {
  it('picks the same palette entry for the same seed', () => {
    for (const seed of SEEDS) {
      const web = avatarColors(seed);
      const email = monogramColors(seed);
      expect(email.bg, `${seed} bg`).toBe(hslToHexIndependently(parseHsl(web.bg)));
      expect(email.fg, `${seed} fg`).toBe(hslToHexIndependently(parseHsl(web.fg)));
    }
  });

  it('spreads seeds across the palette rather than collapsing onto one colour', () => {
    // Guards the hash, not the conversion: a broken `hash` still returns a valid
    // colour for every seed, so the parity check above would stay green while
    // every newsletter in the digest wore the same chip.
    const distinct = new Set(SEEDS.map((s) => monogramColors(s).bg));
    expect(distinct.size).toBeGreaterThan(1);
  });

  it('derives the same initials', () => {
    for (const name of ['Platformer', 'Node Weekly', 'The Pragmatic Engineer', '', '   ', 'x']) {
      expect(monogramInitials(name), name).toBe(senderInitials(name));
    }
  });
});
