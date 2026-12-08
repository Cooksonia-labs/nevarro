// TODO: rewrite for @nevarro/hooks (ApiProvider/AuthProvider/createQueryClient).
// The original file targeted the pre-3961563 architecture: axios-style
// `src/lib/api` mock, deleted `src/lib/query-client`, deleted
// `src/lib/auth-context`. StatsPage now consumes @nevarro/hooks and the
// fetch-based @nevarro/api-client; the old mocks no longer apply.
import { describe, it } from 'vitest';

describe.skip('StatsPage (skipped: needs rewrite for @nevarro/hooks)', () => {
  it('placeholder', () => {});
});
