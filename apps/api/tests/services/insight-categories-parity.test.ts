import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { INSIGHT_CATEGORIES } from '../../src/services/insights/prompt.js';

/**
 * `INSIGHT_CATEGORIES` mirrors `INTEREST_TOPICS` in
 * `packages/api-client/src/interests.ts` rather than importing it: `apps/api`
 * deliberately doesn't depend on its own client package (see the note above
 * `InterestsBody` in `schemas/auth.ts` — the client owns the vocabulary, the API
 * shape-validates), and a server importing its client would invert that.
 *
 * A mirrored list drifts silently, and drift here is worse than cosmetic: an
 * insight's category is the join key into `contentScoreFor` and
 * `User.interests`, so a category the taxonomy no longer contains matches
 * nothing and the insight quietly stops influencing ranking.
 *
 * So the list is read off disk and compared. That keeps the runtime dependency
 * direction intact while still failing loudly the moment the two diverge.
 */

const INTERESTS_PATH = fileURLToPath(
  new URL('../../../../packages/api-client/src/interests.ts', import.meta.url),
);

function clientInterestIds(): string[] {
  const source = readFileSync(INTERESTS_PATH, 'utf8');
  const block = /export const INTEREST_TOPICS[\s\S]*?\n\] as const;/.exec(source)?.[0];
  if (!block) throw new Error('could not locate INTEREST_TOPICS in the client package');
  return [...block.matchAll(/\bid:\s*'([a-z0-9-]+)'/g)].map((m) => m[1]!);
}

describe('insight categories mirror the client interest taxonomy', () => {
  it('finds the client list (guards the regex itself against a refactor)', () => {
    const ids = clientInterestIds();
    expect(ids.length).toBeGreaterThan(5);
    expect(ids).toContain('tech');
  });

  it('matches INTEREST_TOPICS exactly, plus the "other" escape hatch', () => {
    const expected = [...clientInterestIds(), 'other'];
    expect(INSIGHT_CATEGORIES).toEqual(expected);
  });

  it('keeps "other" last so the prompt reads as a fallback', () => {
    expect(INSIGHT_CATEGORIES[INSIGHT_CATEGORIES.length - 1]).toBe('other');
  });
});
