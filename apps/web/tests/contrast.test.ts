import { describe, expect, it } from 'vitest';
import { auditContrast, contrastRatio, AA_NORMAL, AA_LARGE } from '@nevarro/ui';

/**
 * Task 4.14 step 4: every text/background combination must clear AA
 * (4.5:1 normal, 3:1 large text + UI graphics). The audited pairs are
 * the real combinations the app paints — see packages/ui/src/contrast.ts.
 *
 * This is the regression guard: if anyone retunes a token and pushes a
 * body-text pair under 4.5, this goes red before it ships. Sub-4.5
 * combinations are only allowed where usage is genuinely large/UI, and
 * those are enumerated (not blanket-suppressed) in CONTRAST_PAIRS.
 */
describe('token contrast (WCAG AA)', () => {
  const rows = auditContrast();
  const enforced = rows.filter((r) => r.enforced);
  const exempt = rows.filter((r) => !r.enforced);

  it('audits both light and dark for every pair', () => {
    // 18 pairs x 2 modes — keep this in sync so a dropped pair is caught.
    expect(rows.length).toBe(36);
  });

  it.each(enforced)('$usage [$mode] $fgLabel on $bgLabel = $ratio:1 (needs $required:1)', (row) => {
    expect(
      row.ratio,
      `${row.usage} (${row.mode}): ${row.fgLabel} ${row.fgHex} on ${row.bgLabel} ${row.bgHex} ` +
        `is ${row.ratio}:1, below the ${row.required}:1 floor for ${row.kind} text`,
    ).toBeGreaterThanOrEqual(row.required);
  });

  it('documents every exempt pair with a written rationale', () => {
    // An exemption without a note is just a silenced failure — forbid it.
    for (const row of exempt) {
      expect(row.note, `exempt pair "${row.usage}" must carry a rationale`).toBeTruthy();
    }
  });

  it('sanity-checks the math against known anchors', () => {
    // Pure black on pure white is the 21:1 ceiling.
    expect(Math.round(contrastRatio('#000000', '#ffffff'))).toBe(21);
    // Identical colors are the 1:1 floor.
    expect(contrastRatio('#1F3A6B', '#1F3A6B')).toBeCloseTo(1, 5);
  });

  it('keeps the AA constants honest', () => {
    expect(AA_NORMAL).toBe(4.5);
    expect(AA_LARGE).toBe(3);
  });
});
