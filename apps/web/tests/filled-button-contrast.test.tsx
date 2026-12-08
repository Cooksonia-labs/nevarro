import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * `text-white` on a filled `--accent` or `--danger` button is a dark-mode
 * contrast failure: 2.41:1 and 2.77:1 respectively, against an AA floor of 4.5.
 * Both tokens lighten in dark mode, so white sits on a pale fill. The house
 * token is `--n-50`, which flips with the theme and clears AA on both fills in
 * both modes (6.25 / 7.76 / 4.62 / 6.77).
 *
 * The token audit in `contrast.test.ts` cannot catch this: a hard-coded
 * `text-white` never passes through the token pair it checks. So this reads the
 * source instead, which is crude but is the only thing that actually sees the
 * regression. Five components had it — the inbox Top pick "Read" CTA among them.
 *
 * If a legitimate case ever needs white on a filled token, add it to ALLOWED
 * with a written reason rather than deleting the test.
 */

const FILES = [
  'src/components/inbox/TopPickCard.tsx',
  'src/components/delight/MilestoneCard.tsx',
  'src/components/delight/SnakeGame.tsx',
  'src/components/avatar/AvatarPickerDialog.tsx',
  'src/components/settings/DeleteAccountDialog.tsx',
];

const ALLOWED: Record<string, string> = {};

// vitest runs with cwd = apps/web, so resolve from there rather than from
// import.meta.url — the transformed module's URL base is not the source file.
function read(rel: string): string {
  return readFileSync(resolve(process.cwd(), rel), 'utf8');
}

describe('filled accent/danger buttons', () => {
  it('never label a filled token button with text-white', () => {
    const offenders: string[] = [];

    for (const rel of FILES) {
      if (ALLOWED[rel]) continue;
      const src = read(rel);

      // Only flag `text-white` near a token fill — a white label on a photo or
      // a dark surface is fine. Same JSX element in practice means within a few
      // lines, since the fill and the className sit side by side.
      const lines = src.split('\n');
      lines.forEach((line, i) => {
        if (!line.includes('text-white')) return;
        const window = lines.slice(Math.max(0, i - 3), i + 4).join('\n');
        if (/var\(--accent\)|var\(--danger\)/.test(window)) {
          offenders.push(`${rel}:${i + 1}`);
        }
      });
    }

    expect(
      offenders,
      `text-white on a filled --accent/--danger button fails AA in dark mode. ` +
        `Use text-[color:var(--n-50)], which flips with the theme. Offenders: ${offenders.join(', ')}`,
    ).toEqual([]);
  });
});
